import { fetchStreetRoute, flattenStepPaths } from './streetRouter.js';

const GBFS_FEEDS = {
  vrnnextbike: 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_vn/gbfs.json',
  dott_kl: 'https://gbfs.api.ridedott.com/public/v2/kaiserslautern/gbfs.json',
  stadtmobil_kl: 'https://api.mobidata-bw.de/sharing/gbfs/v3/stadtmobil_rhein-neckar/gbfs',
};

// Kaiserslautern bounding box
const KL_BBOX = { minLat: 49.37, maxLat: 49.51, minLon: 7.64, maxLon: 7.89 };
const CACHE_FRESH_MS = 90_000; // 90s frisch
const CACHE_STALE_MS = 600_000; // bis 10 Min sofort aus Cache (Stale-While-Revalidate)
const STATIC_TTL_MS = 1_800_000; // 30 Min Cache für Discovery-URLs & statische Stationsnamen

let inFlightRefresh = null;
const staticCache = new Map();

let cache = {
  fetchedAt: 0,
  stations: [],
  scooters: [],
  carStations: [],
  meta: {
    vrnnextbikeStations: 0,
    vrnnextbikeBikes: 0,
    dottScooters: 0,
    stadtmobilCars: 0,
    version: '2.3/3.0',
  },
};

function inKaiserslautern(lat, lon) {
  return (
    lat >= KL_BBOX.minLat &&
    lat <= KL_BBOX.maxLat &&
    lon >= KL_BBOX.minLon &&
    lon <= KL_BBOX.maxLon
  );
}

function haversineMeters(c1, c2) {
  if (!c1 || !c2 || c1.length < 2 || c2.length < 2) return 999999;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchJson(url, timeoutMs = 3800) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchStaticCached(key, url) {
  const hit = staticCache.get(key);
  if (hit && Date.now() - hit.ts < STATIC_TTL_MS) return hit.data;
  const data = await fetchJson(url, 4000);
  staticCache.set(key, { ts: Date.now(), data });
  return data;
}

function pickFeedUrl(discoveryJson, feedName) {
  const langData =
    discoveryJson?.data?.de ||
    discoveryJson?.data?.en ||
    Object.values(discoveryJson?.data || {})[0];
  const feeds = langData?.feeds || [];
  return feeds.find((f) => f.name === feedName)?.url || null;
}

async function loadVrnNextbike() {
  const disc = await fetchStaticCached('disc-nb', GBFS_FEEDS.vrnnextbike);
  const infoUrl = pickFeedUrl(disc, 'station_information');
  const statusUrl = pickFeedUrl(disc, 'station_status');
  if (!infoUrl || !statusUrl) return [];

  const [infoJson, statusJson] = await Promise.all([
    fetchStaticCached('info-nb', infoUrl),
    fetchJson(statusUrl),
  ]);
  const statusMap = new Map(
    (statusJson.data?.stations || []).map((st) => [String(st.station_id), st])
  );

  return (infoJson.data?.stations || [])
    .filter((st) => inKaiserslautern(st.lat, st.lon))
    .map((st) => {
      const status = statusMap.get(String(st.station_id));
      const available = Number(status?.num_bikes_available ?? 0);
      return {
        id: `nb-${st.station_id}`,
        stationId: String(st.station_id),
        type: 'bike',
        provider: 'VRNnextbike',
        name: (st.name || 'VRNnextbike Station').trim(),
        coords: [Number(st.lat), Number(st.lon)],
        bikesAvailable: available,
        docksAvailable: Number(status?.num_docks_available ?? 0),
        isRenting: status?.is_renting !== false,
        rentalUri: st.rental_uris?.web || `https://nxtb.it/p/${st.station_id}`,
        priceLabel: '1,00 € / 30 Min',
      };
    });
}

async function loadDottScooters() {
  const disc = await fetchStaticCached('disc-dott', GBFS_FEEDS.dott_kl);
  const freeBikesUrl = pickFeedUrl(disc, 'free_bike_status');
  if (!freeBikesUrl) return [];

  const fbJson = await fetchJson(freeBikesUrl);
  return (fbJson.data?.bikes || [])
    .filter(
      (b) =>
        !b.is_disabled &&
        !b.is_reserved &&
        inKaiserslautern(b.lat, b.lon) &&
        (b.current_fuel_percent == null || b.current_fuel_percent >= 0.15)
    )
    .map((b) => ({
      id: `dott-${b.bike_id}`,
      bikeId: b.bike_id,
      type: 'scooter',
      provider: 'Dott',
      name: 'Dott E-Scooter',
      coords: [Number(b.lat), Number(b.lon)],
      batteryPct:
        b.current_fuel_percent != null ? Math.round(b.current_fuel_percent * 100) : null,
      rangeMeters: b.current_range_meters != null ? Math.round(b.current_range_meters) : null,
      rentalUri: b.rental_uris?.ios || b.rental_uris?.android || null,
      priceLabel: '1,00 € + 0,25 €/Min',
    }));
}

async function loadStadtmobilCars() {
  const disc = await fetchStaticCached('disc-smr', GBFS_FEEDS.stadtmobil_kl);
  const feeds = disc?.data?.feeds || [];
  const infoUrl = feeds.find((f) => f.name === 'station_information')?.url;
  const statusUrl = feeds.find((f) => f.name === 'station_status')?.url;
  if (!infoUrl || !statusUrl) return [];

  const [infoJson, statusJson] = await Promise.all([
    fetchStaticCached('info-smr', infoUrl),
    fetchJson(statusUrl),
  ]);
  const statusMap = new Map(
    (statusJson.data?.stations || []).map((st) => [String(st.station_id), st])
  );

  return (infoJson.data?.stations || [])
    .filter((st) => inKaiserslautern(st.lat, st.lon))
    .map((st) => {
      const status = statusMap.get(String(st.station_id));
      const available = Number(status?.num_vehicles_available ?? 0);
      const rawName = Array.isArray(st.name) ? st.name[0]?.text : st.name;
      return {
        id: `smr-${st.station_id}`,
        stationId: String(st.station_id),
        type: 'car',
        provider: 'stadtmobil Rhein-Neckar',
        name: (rawName || 'stadtmobil Station').trim(),
        coords: [Number(st.lat), Number(st.lon)],
        carsAvailable: available,
        isRenting: status?.is_renting !== false,
        priceLabel: 'ab 2,90 €/Std + 0,29 €/km',
      };
    });
}

async function refreshGbfsSnapshot() {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    try {
      const [stationsRes, scootersRes, carsRes] = await Promise.allSettled([
        loadVrnNextbike(),
        loadDottScooters(),
        loadStadtmobilCars(),
      ]);

      const stations = stationsRes.status === 'fulfilled' ? stationsRes.value : cache.stations;
      const scooters = scootersRes.status === 'fulfilled' ? scootersRes.value : cache.scooters;
      const carStations = carsRes.status === 'fulfilled' ? carsRes.value : cache.carStations;

      const totalBikes = stations.reduce((sum, s) => sum + s.bikesAvailable, 0);
      const totalCars = carStations.reduce((sum, s) => sum + s.carsAvailable, 0);

      cache = {
        fetchedAt: Date.now(),
        stations,
        scooters,
        carStations,
        meta: {
          vrnnextbikeStations: stations.length,
          vrnnextbikeBikes: totalBikes,
          dottScooters: scooters.length,
          stadtmobilCars: totalCars,
          version: '2.3/3.0',
        },
      };
      return cache;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function getGbfsSnapshot() {
  const age = Date.now() - cache.fetchedAt;
  const hasData =
    cache.stations.length > 0 || cache.scooters.length > 0 || cache.carStations.length > 0;

  if (hasData && age < CACHE_FRESH_MS) {
    return cache;
  }

  // Stale-While-Revalidate: sofortige Antwort aus Cache + Hintergrund-Update
  if (hasData && age < CACHE_STALE_MS) {
    refreshGbfsSnapshot().catch(() => {});
    return cache;
  }

  return refreshGbfsSnapshot();
}

/**
 * Liefert Live-Stationen (nur mit verfügbaren Fahrzeugen!) & nahegelegene E-Scooter für die Karte.
 */
export async function getGbfsMapVehicles(centerCoords = [49.4401, 7.7716], maxScooters = 45) {
  const snap = await getGbfsSnapshot();

  const bikeMarkers = snap.stations
    .filter((st) => st.bikesAvailable > 0 && st.isRenting)
    .map((st) => ({
      id: st.id,
      type: 'bike',
      provider: 'VRNnextbike (GBFS 2.3)',
      label: `${st.name} (${st.bikesAvailable} Räder frei)`,
      coords: st.coords,
      price: st.priceLabel,
      bikesAvailable: st.bikesAvailable,
    }));

  const carMarkers = snap.carStations
    .filter((st) => st.carsAvailable > 0 && st.isRenting)
    .map((st) => ({
      id: st.id,
      type: 'car',
      provider: 'stadtmobil (GBFS 3.0)',
      label: `${st.name} (${st.carsAvailable} ${st.carsAvailable === 1 ? 'Auto' : 'Autos'} frei)`,
      coords: st.coords,
      price: st.priceLabel,
      carsAvailable: st.carsAvailable,
    }));

  const scooterMarkers = [...snap.scooters]
    .sort((a, b) => haversineMeters(centerCoords, a.coords) - haversineMeters(centerCoords, b.coords))
    .slice(0, maxScooters)
    .map((sc) => ({
      id: sc.id,
      type: 'scooter',
      provider: 'Dott (GBFS 2.3)',
      label: `Dott E-Scooter${sc.batteryPct != null ? ` · ${sc.batteryPct} % Akku` : ''}${
        sc.rangeMeters != null ? ` (${(sc.rangeMeters / 1000).toFixed(1).replace('.', ',')} km)` : ''
      }`,
      coords: sc.coords,
      price: sc.priceLabel,
      batteryPct: sc.batteryPct,
    }));

  return {
    meta: snap.meta,
    vehicles: [...bikeMarkers, ...carMarkers, ...scooterMarkers],
  };
}

/**
 * Berechnet echte GBFS-2.3-Routenoptionen (VRNnextbike + Dott E-Scooter) für Start -> Ziel
 * unter Berücksichtigung von maxWalkMeters.
 */
export async function getGbfsRoutes(from, to, maxWalkMeters = 350, excludedModes = new Set()) {
  const fromCoords = from?.coords;
  const toCoords = to?.coords;
  if (!fromCoords || !toCoords) return { routes: [], alternatives: [], meta: cache.meta };

  const snap = await getGbfsSnapshot();
  const directDistM = haversineMeters(fromCoords, toCoords);
  const routes = [];
  const alternatives = [];

  // Wenn die Gesamtstrecke bereits als laufbar gilt, keine GBFS-Direktrouten vorschlagen
  if (directDistM <= maxWalkMeters) {
    return { routes: [], alternatives: [], meta: snap.meta };
  }

  // Strikte Einhaltung von maxWalkMeters für Anmarsch zu Rad, E-Scooter und Carsharing
  const maxBikeWalkM = maxWalkMeters;
  const maxScooterWalkM = maxWalkMeters;

  // 1. Nearest available VRNnextbike station near Start & Dropoff station near Destination
  if (!excludedModes.has('bike') && directDistM <= 11_000 && snap.stations.length > 0) {
    const startStation = snap.stations
      .filter((s) => s.bikesAvailable > 0 && s.isRenting)
      .map((s) => ({ ...s, distM: haversineMeters(fromCoords, s.coords) }))
      .sort((a, b) => a.distM - b.distM)[0];

    const endStation = snap.stations
      .map((s) => ({ ...s, distM: haversineMeters(toCoords, s.coords) }))
      .sort((a, b) => a.distM - b.distM)[0];

    if (
      startStation &&
      endStation &&
      startStation.stationId !== endStation.stationId &&
      startStation.distM <= maxBikeWalkM &&
      endStation.distM <= maxBikeWalkM
    ) {
      const [walkStartRoute, bikeRoute, walkEndRoute] = await Promise.all([
        fetchStreetRoute('foot', fromCoords, startStation.coords, 2000),
        fetchStreetRoute('bike', startStation.coords, endStation.coords, 2200),
        endStation.distM > 50
          ? fetchStreetRoute('foot', endStation.coords, toCoords, 2000)
          : Promise.resolve(null),
      ]);

      const walkStartDistM = walkStartRoute?.distanceM || Math.round(startStation.distM);
      const walkEndDistM = walkEndRoute?.distanceM || Math.round(endStation.distM);
      const walkStartMin = Math.max(
        1,
        walkStartRoute ? Math.round(walkStartRoute.durationSec / 60) : Math.round(walkStartDistM / 75)
      );
      const walkEndMin =
        endStation.distM > 50
          ? Math.max(
              1,
              walkEndRoute ? Math.round(walkEndRoute.durationSec / 60) : Math.round(walkEndDistM / 75)
            )
          : 0;
      const rideDistM =
        bikeRoute?.distanceM || Math.max(300, haversineMeters(startStation.coords, endStation.coords) * 1.22);
      const rideMin = Math.max(
        3,
        bikeRoute ? Math.round(bikeRoute.durationSec / 60) : Math.round((rideDistM / 1000 / 15) * 60)
      );
      const totalMin = walkStartMin + rideMin + walkEndMin;
      const priceEur = rideMin <= 30 ? 1.0 : 2.0;
      const distKmLabel = (rideDistM / 1000).toFixed(1).replace('.', ',');

      const steps = [
        {
          mode: 'walk',
          label: `${Math.round(walkStartDistM)} m (${walkStartMin} Min) zu Station „${startStation.name}“ (${startStation.bikesAvailable} Räder frei)`,
          provider: 'Fußweg',
          durationMin: walkStartMin,
          priceEur: 0,
          fromCoords,
          toCoords: startStation.coords,
          path: walkStartRoute?.path || [fromCoords, startStation.coords],
        },
        {
          mode: 'bike',
          label: `VRNnextbike (${distKmLabel} km) bis Station „${endStation.name}“`,
          provider: 'VRNnextbike',
          durationMin: rideMin,
          priceEur,
          fromCoords: startStation.coords,
          toCoords: endStation.coords,
          path: bikeRoute?.path || [startStation.coords, endStation.coords],
        },
      ];
      if (endStation.distM > 50) {
        steps.push({
          mode: 'walk',
          label: `${Math.round(walkEndDistM)} m (${walkEndMin} Min) bis ${to.shortName || 'Ziel'}`,
          provider: 'Fußweg',
          durationMin: walkEndMin,
          priceEur: 0,
          fromCoords: endStation.coords,
          toCoords,
          path: walkEndRoute?.path || [endStation.coords, toCoords],
        });
      }

      const path = flattenStepPaths(steps, [fromCoords, startStation.coords, endStation.coords, toCoords]);

      routes.push({
        id: `gbfs-nextbike-${startStation.stationId}`,
        source: 'gbfs-2.3',
        category: 'cheapest',
        badge: `VRNnextbike · ${startStation.bikesAvailable} Räder frei`,
        name: `VRNnextbike (${startStation.name})`,
        providers: ['VRNnextbike'],
        durationMin: totalMin,
        priceEur,
        transfers: 0,
        accessible: false,
        co2Grams: 0,
        departure: `${Math.round(walkStartDistM)} m entfernt · sofort verfügbar`,
        departureTs: Date.now(),
        color: '#047857',
        steps,
        path,
      });

      alternatives.push({
        id: `gbfs-alt-nextbike-${startStation.stationId}`,
        type: 'bike',
        badge: `VRNnextbike · ${startStation.bikesAvailable} Räder frei`,
        name: `VRNnextbike ab „${startStation.name}“`,
        provider: 'VRNnextbike',
        durationMin: totalMin,
        priceEur,
        accessible: false,
        pickupInfo: `${Math.round(walkStartDistM)} m entfernt · ${startStation.bikesAvailable} Räder verfügbar`,
        color: '#047857',
        steps,
        path,
      });
    }
  }

  // 2. Nearest available Dott E-Scooter with sufficient battery range
  if (!excludedModes.has('scooter') && directDistM <= 8_000 && snap.scooters.length > 0) {
    const rideEstM = directDistM * 1.22;
    const nearestScooter = snap.scooters
      .filter((sc) => sc.rangeMeters == null || sc.rangeMeters >= rideEstM + 500)
      .map((sc) => ({ ...sc, distM: haversineMeters(fromCoords, sc.coords) }))
      .sort((a, b) => a.distM - b.distM)[0];

    if (nearestScooter && nearestScooter.distM <= maxScooterWalkM) {
      const [walkToScooterRoute, scooterRideRoute] = await Promise.all([
        fetchStreetRoute('foot', fromCoords, nearestScooter.coords, 2000),
        fetchStreetRoute('bike', nearestScooter.coords, toCoords, 2200),
      ]);

      const walkDistM = walkToScooterRoute?.distanceM || Math.round(nearestScooter.distM);
      const walkMin = Math.max(
        1,
        walkToScooterRoute ? Math.round(walkToScooterRoute.durationSec / 60) : Math.round(walkDistM / 75)
      );
      const rideDistM =
        scooterRideRoute?.distanceM ||
        Math.max(250, haversineMeters(nearestScooter.coords, toCoords) * 1.22);
      // E-Scooter ~18 km/h Durchschnitt auf Radwegen/Straßen
      const rideMin = Math.max(2, Math.round((rideDistM / 1000 / 18) * 60));
      const totalMin = walkMin + rideMin;
      const priceEur = Number((1.0 + rideMin * 0.25).toFixed(2));
      const distKmLabel = (rideDistM / 1000).toFixed(1).replace('.', ',');
      const batteryInfo =
        nearestScooter.batteryPct != null ? `${nearestScooter.batteryPct} % Akku` : 'Verfügbar';
      const rangeInfo =
        nearestScooter.rangeMeters != null
          ? ` · ${(nearestScooter.rangeMeters / 1000).toFixed(1).replace('.', ',')} km Reichweite`
          : '';

      const steps = [
        {
          mode: 'walk',
          label: `${Math.round(walkDistM)} m (${walkMin} Min) zum Dott E-Scooter (${batteryInfo})`,
          provider: 'Fußweg',
          durationMin: walkMin,
          priceEur: 0,
          fromCoords,
          toCoords: nearestScooter.coords,
          path: walkToScooterRoute?.path || [fromCoords, nearestScooter.coords],
        },
        {
          mode: 'scooter',
          label: `Dott E-Scooter (${distKmLabel} km) direkt bis ${to.shortName || 'Ziel'}`,
          provider: 'Dott',
          durationMin: rideMin,
          priceEur,
          fromCoords: nearestScooter.coords,
          toCoords,
          path: scooterRideRoute?.path || [nearestScooter.coords, toCoords],
        },
      ];

      const path = flattenStepPaths(steps, [fromCoords, nearestScooter.coords, toCoords]);

      routes.push({
        id: `gbfs-dott-${nearestScooter.bikeId.slice(0, 8)}`,
        source: 'gbfs-2.3',
        category: 'fastest',
        badge: `Dott · ${batteryInfo}`,
        name: `Dott E-Scooter (${Math.round(walkDistM)} m entfernt)`,
        providers: ['Dott'],
        durationMin: totalMin,
        priceEur,
        transfers: 0,
        accessible: false,
        co2Grams: 0,
        departure: `Sofort verfügbar (${batteryInfo}${rangeInfo})`,
        departureTs: Date.now(),
        color: '#6d28d9',
        steps,
        path,
      });

      alternatives.push({
        id: `gbfs-alt-dott-${nearestScooter.bikeId.slice(0, 8)}`,
        type: 'scooter',
        badge: `Dott · ${batteryInfo}`,
        name: `Dott E-Scooter (${Math.round(walkDistM)} m entfernt)`,
        provider: 'Dott',
        durationMin: totalMin,
        priceEur,
        accessible: false,
        pickupInfo: `${Math.round(walkDistM)} m entfernt · ${batteryInfo}${rangeInfo}`,
        color: '#6d28d9',
        steps,
        path,
      });
    }
  }

  // 3. Nearest available stadtmobil Carsharing station (GBFS 3.0)
  if (!excludedModes.has('car') && directDistM >= 800 && snap.carStations.length > 0) {
    const carStation = snap.carStations
      .filter((s) => s.carsAvailable > 0 && s.isRenting)
      .map((s) => ({ ...s, distM: haversineMeters(fromCoords, s.coords) }))
      .sort((a, b) => a.distM - b.distM)[0];

    const maxCarWalkM = maxWalkMeters;
    if (carStation && carStation.distM <= maxCarWalkM) {
      const [walkToCarRoute, carDriveRoute] = await Promise.all([
        fetchStreetRoute('foot', fromCoords, carStation.coords, 2000),
        fetchStreetRoute('car', carStation.coords, toCoords, 2200),
      ]);

      const walkDistM = walkToCarRoute?.distanceM || Math.round(carStation.distM);
      const walkMin = Math.max(
        1,
        walkToCarRoute ? Math.round(walkToCarRoute.durationSec / 60) : Math.round(walkDistM / 75)
      );
      const estDistKm = carDriveRoute
        ? Math.max(0.5, carDriveRoute.distanceM / 1000)
        : Math.max(0.8, (haversineMeters(carStation.coords, toCoords) * 1.25) / 1000);
      const avgSpeedKmh = estDistKm <= 6 ? 35 : estDistKm <= 20 ? 60 : 110;
      const driveDistKm = estDistKm;
      const driveMin = carDriveRoute
        ? Math.max(3, Math.round(carDriveRoute.durationSec / 60))
        : Math.max(3, Math.round((driveDistKm / avgSpeedKmh) * 60));
      const totalMin = walkMin + driveMin;
      const hours = Math.max(1, Math.ceil(totalMin / 60));
      const priceEur = Number((hours * 2.9 + driveDistKm * 0.29).toFixed(2));
      const distKmLabel = driveDistKm.toFixed(1).replace('.', ',');

      const steps = [
        {
          mode: 'walk',
          label: `${Math.round(walkDistM)} m (${walkMin} Min) zu stadtmobil „${carStation.name}“ (${carStation.carsAvailable} frei)`,
          provider: 'Fußweg',
          durationMin: walkMin,
          priceEur: 0,
          fromCoords,
          toCoords: carStation.coords,
          path: walkToCarRoute?.path || [fromCoords, carStation.coords],
        },
        {
          mode: 'car',
          label: `stadtmobil Carsharing (${distKmLabel} km) bis ${to.shortName || 'Ziel'}`,
          provider: 'stadtmobil Rhein-Neckar',
          durationMin: driveMin,
          priceEur,
          fromCoords: carStation.coords,
          toCoords,
          path: carDriveRoute?.path || [carStation.coords, toCoords],
        },
      ];

      const path = flattenStepPaths(steps, [fromCoords, carStation.coords, toCoords]);

      routes.push({
        id: `gbfs-stadtmobil-${carStation.stationId}`,
        source: 'gbfs-3.0',
        category: 'comfortable',
        badge: `stadtmobil · ${carStation.carsAvailable} frei`,
        name: `stadtmobil Carsharing (${carStation.name})`,
        providers: ['stadtmobil Rhein-Neckar'],
        durationMin: totalMin,
        priceEur,
        transfers: 0,
        accessible: true,
        co2Grams: Math.round(driveDistKm * 110),
        departure: `${Math.round(walkDistM)} m entfernt · sofort verfügbar`,
        departureTs: Date.now(),
        color: '#be185d',
        steps,
        path,
      });

      alternatives.push({
        id: `gbfs-alt-stadtmobil-${carStation.stationId}`,
        type: 'carsharing',
        badge: `stadtmobil · ${carStation.carsAvailable} frei`,
        name: `stadtmobil ab „${carStation.name}“`,
        provider: 'stadtmobil Rhein-Neckar',
        durationMin: totalMin,
        priceEur,
        accessible: true,
        pickupInfo: `${Math.round(walkDistM)} m entfernt · ${carStation.carsAvailable} ${
          carStation.carsAvailable === 1 ? 'Auto' : 'Autos'
        } live verfügbar`,
        color: '#be185d',
        steps,
        path,
      });
    }
  }

  return { routes, alternatives, meta: snap.meta };
}

/**
 * Findet das beste GBFS-Fahrzeug (Dott E-Scooter oder VRNnextbike) um einen zu langen
 * Vorlauf- oder Nachlauf-Fußweg (> maxWalkMeters) in einer ÖPNV-Kette zu ersetzen.
 */
function findBestMicromobilityForLeg(
  snap,
  legStartCoords,
  legEndCoords,
  legDistM,
  maxWalkMeters,
  excludedModes = new Set()
) {
  const options = [];

  // Option A: Dott E-Scooter in Gehweite (<= maxWalkMeters)
  const scooter = excludedModes.has('scooter')
    ? null
    : snap.scooters
        .filter((sc) => sc.rangeMeters == null || sc.rangeMeters >= legDistM * 1.25 + 300)
        .map((sc) => ({ ...sc, walkM: haversineMeters(legStartCoords, sc.coords) }))
        .filter((sc) => sc.walkM <= maxWalkMeters)
        .sort((a, b) => a.walkM - b.walkM)[0];

  if (scooter) {
    const walkMin = Math.max(1, Math.round(scooter.walkM / 75));
    const rideMin = Math.max(2, Math.round(((legDistM * 1.2) / 1000 / 18) * 60));
    const priceEur = Number((1.0 + rideMin * 0.25).toFixed(2));
    options.push({
      mode: 'scooter',
      provider: 'Dott',
      walkM: Math.round(scooter.walkM),
      totalMin: walkMin + rideMin,
      priceEur,
      label: `Dott E-Scooter (${Math.round(scooter.walkM)} m, ${scooter.batteryPct ?? '?'} % Akku · ${(legDistM / 1000).toFixed(1).replace('.', ',')} km)`,
      vehicleCoords: scooter.coords,
      dropoffCoords: legEndCoords,
      walkMin,
      rideMin,
    });
  }

  // Option B: VRNnextbike Station an Start & Ziel dieses Abschnitts (<= maxWalkMeters)
  const startSt = excludedModes.has('bike')
    ? null
    : snap.stations
        .filter((s) => s.bikesAvailable > 0 && s.isRenting)
        .map((s) => ({ ...s, walkM: haversineMeters(legStartCoords, s.coords) }))
        .filter((s) => s.walkM <= maxWalkMeters)
        .sort((a, b) => a.walkM - b.walkM)[0];

  const endSt = excludedModes.has('bike')
    ? null
    : snap.stations
        .map((s) => ({ ...s, walkM: haversineMeters(legEndCoords, s.coords) }))
        .filter((s) => s.walkM <= maxWalkMeters)
        .sort((a, b) => a.walkM - b.walkM)[0];

  if (startSt && endSt && startSt.stationId !== endSt.stationId) {
    const walkStartMin = Math.max(1, Math.round(startSt.walkM / 75));
    const walkEndMin = endSt.walkM > 40 ? Math.max(1, Math.round(endSt.walkM / 75)) : 0;
    const rideMin = Math.max(2, Math.round(((legDistM * 1.2) / 1000 / 15) * 60));
    options.push({
      mode: 'bike',
      provider: 'VRNnextbike',
      walkM: Math.round(startSt.walkM),
      endWalkM: Math.round(endSt.walkM),
      totalMin: walkStartMin + rideMin + walkEndMin,
      priceEur: 1.0,
      label: `VRNnextbike „${startSt.name}“ → „${endSt.name}“ (${startSt.bikesAvailable} Räder frei)`,
      vehicleCoords: startSt.coords,
      dropoffCoords: endSt.coords,
      walkMin: walkStartMin,
      endWalkMin: walkEndMin,
      rideMin,
    });
  }

  return options.sort((a, b) => a.totalMin - b.totalMin)[0] || null;
}

/**
 * Prüft ÖPNV-Verbindungen auf Vor-/Nachlauf-Fußwege > maxWalkMeters und baut bei Bedarf
 * eine optimierte intermodale Mobilitätskette (Dott / VRNnextbike + Bus/Zug).
 */
export async function buildIntermodalChains(
  transitRoutes,
  from,
  to,
  maxWalkMeters = 350,
  excludedModes = new Set()
) {
  if (
    !transitRoutes ||
    transitRoutes.length === 0 ||
    (excludedModes.has('scooter') && excludedModes.has('bike'))
  ) {
    return [];
  }
  const snap = await getGbfsSnapshot();
  const chains = [];

  for (const route of transitRoutes.slice(0, 3)) {
    const steps = route.steps || [];
    if (steps.length < 2) continue;

    // Schätze Fußweg-Distanz aus Gehzeit (~75 m / Min)
    const walkThresholdMin = Math.max(2, Math.ceil(maxWalkMeters / 75));
    const firstStep = steps[0];
    const lastStep = steps[steps.length - 1];

    const needsFirstMile = firstStep.mode === 'walk' && firstStep.durationMin > walkThresholdMin;
    const needsLastMile = lastStep.mode === 'walk' && lastStep.durationMin > walkThresholdMin;

    if (!needsFirstMile && !needsLastMile) continue;

    let firstMileReplacement = null;
    let lastMileReplacement = null;
    const addedProviders = [];
    let extraPrice = 0;
    let timeSaved = 0;

    if (needsFirstMile && from?.coords) {
      const approxDistM = firstStep.durationMin * 75;
      const legEnd = firstStep.toCoords || steps[1]?.fromCoords || route.path?.[Math.min(2, (route.path?.length || 1) - 1)];
      if (legEnd) {
        const mm = findBestMicromobilityForLeg(
          snap,
          from.coords,
          legEnd,
          approxDistM,
          maxWalkMeters,
          excludedModes
        );
        if (mm && mm.totalMin < firstStep.durationMin) {
          const [walkSeg, rideSeg] = await Promise.all([
            mm.walkM > 35
              ? fetchStreetRoute('foot', from.coords, mm.vehicleCoords, 1800)
              : Promise.resolve(null),
            fetchStreetRoute('bike', mm.vehicleCoords, mm.dropoffCoords || legEnd, 2000),
          ]);

          timeSaved += firstStep.durationMin - mm.totalMin;
          extraPrice += mm.priceEur;
          addedProviders.push(mm.provider);

          const replacementSteps = [];
          if (mm.walkM > 35) {
            replacementSteps.push({
              mode: 'walk',
              label: `${mm.walkM} m (${mm.walkMin} Min) zu ${mm.provider}`,
              provider: 'Fußweg',
              durationMin: mm.walkMin,
              priceEur: 0,
              fromCoords: from.coords,
              toCoords: mm.vehicleCoords,
              path: walkSeg?.path || [from.coords, mm.vehicleCoords],
            });
          }
          replacementSteps.push({
            mode: mm.mode,
            label: `${mm.label} (ersetzt ${firstStep.durationMin} Min Fußweg)`,
            provider: mm.provider,
            durationMin: mm.rideMin || mm.totalMin,
            priceEur: mm.priceEur,
            fromCoords: mm.vehicleCoords,
            toCoords: mm.dropoffCoords || legEnd,
            path: rideSeg?.path || [mm.vehicleCoords, mm.dropoffCoords || legEnd],
          });
          firstMileReplacement = replacementSteps;
        }
      }
    }

    if (needsLastMile && to?.coords) {
      const approxDistM = lastStep.durationMin * 75;
      const legStart =
        lastStep.fromCoords ||
        steps[steps.length - 2]?.toCoords ||
        route.path?.[Math.max(0, (route.path?.length || 1) - 3)];
      if (legStart) {
        const mm = findBestMicromobilityForLeg(
          snap,
          legStart,
          to.coords,
          approxDistM,
          maxWalkMeters,
          excludedModes
        );
        if (mm && mm.totalMin < lastStep.durationMin) {
          const [walkSeg, rideSeg] = await Promise.all([
            mm.walkM > 35
              ? fetchStreetRoute('foot', legStart, mm.vehicleCoords, 1800)
              : Promise.resolve(null),
            fetchStreetRoute('bike', mm.vehicleCoords, mm.dropoffCoords || to.coords, 2000),
          ]);

          timeSaved += lastStep.durationMin - mm.totalMin;
          extraPrice += mm.priceEur;
          addedProviders.push(mm.provider);

          const replacementSteps = [];
          if (mm.walkM > 35) {
            replacementSteps.push({
              mode: 'walk',
              label: `${mm.walkM} m (${mm.walkMin} Min) zu ${mm.provider}`,
              provider: 'Fußweg',
              durationMin: mm.walkMin,
              priceEur: 0,
              fromCoords: legStart,
              toCoords: mm.vehicleCoords,
              path: walkSeg?.path || [legStart, mm.vehicleCoords],
            });
          }
          replacementSteps.push({
            mode: mm.mode,
            label: `${mm.label} (ersetzt ${lastStep.durationMin} Min Fußweg)`,
            provider: mm.provider,
            durationMin: mm.rideMin || mm.totalMin,
            priceEur: mm.priceEur,
            fromCoords: mm.vehicleCoords,
            toCoords: mm.dropoffCoords || to.coords,
            path: rideSeg?.path || [mm.vehicleCoords, mm.dropoffCoords || to.coords],
          });
          lastMileReplacement = replacementSteps;
        }
      }
    }

    if (addedProviders.length > 0) {
      const newSteps = [
        ...(firstMileReplacement || [steps[0]]),
        ...steps.slice(1, steps.length - 1),
        ...(lastMileReplacement || [steps[steps.length - 1]]),
      ];
      const path = flattenStepPaths(newSteps, route.path || []);
      const uniqueAdded = [...new Set(addedProviders)];
      const newDuration = Math.max(3, route.durationMin - timeSaved);
      const baseTransitPrice =
        typeof route.transitPriceEur === 'number' ? route.transitPriceEur : route.priceEur;
      const newPrice = Number((baseTransitPrice + extraPrice).toFixed(2));

      chains.push({
        ...route,
        id: `chain-${route.id}-${uniqueAdded.join('-')}`,
        source: 'intermodal-chain',
        category: 'fastest',
        badge: `Mobilitätskette · ${timeSaved} Min schneller`,
        name: `${route.name} + ${uniqueAdded.join(' / ')}`,
        providers: [...new Set([...route.providers, ...uniqueAdded])],
        durationMin: newDuration,
        priceEur: newPrice,
        transitPriceEur: baseTransitPrice,
        extraPriceEur: Number(extraPrice.toFixed(2)),
        dticketCovered: route.dticketCovered !== false,
        accessible: false,
        color: '#0f766e',
        departure: `${route.departure} · Fußweg ≤ ${maxWalkMeters} m`,
        steps: newSteps,
        path,
      });
    }
  }

  return chains;
}

