import { searchVrnStops, getVrnDepartures, getVrnTrips } from './vrnProvider.js';
import { getUberEstimate } from './uberProvider.js';
import {
  getGbfsMapVehicles,
  getGbfsRoutes,
  buildIntermodalChains,
} from './gbfsProvider.js';
import {
  getRegionalTrainDepartures,
  getRegionalTrainDisruptionsKL,
  getRegionalTrainTrips,
} from './trainsProvider.js';

/**
 * Pluggable Mobility Provider Registry
 */
export const PROVIDERS = {
  vrn: {
    id: 'vrn',
    name: 'VRN OpenData (RapidJSON + Echtzeit)',
    modes: ['bus', 'train', 'tram', 'walk'],
    status: 'live',
    searchStops: searchVrnStops,
    getDepartures: getVrnDepartures,
    getTrips: getVrnTrips,
  },
  trains: {
    id: 'trains',
    name: 'Nahverkehrszüge (Transitous / DELFI + DB Echtzeit)',
    modes: ['train'],
    status: 'live',
    getDepartures: getRegionalTrainDepartures,
    getDisruptionsKL: getRegionalTrainDisruptionsKL,
    getTrips: getRegionalTrainTrips,
  },
  gbfs: {
    id: 'gbfs',
    name: 'GBFS 2.3 Live (VRNnextbike & Dott E-Scooter KL)',
    modes: ['bike', 'scooter'],
    status: 'live',
    getMapVehicles: getGbfsMapVehicles,
    getRoutes: getGbfsRoutes,
    buildIntermodalChains,
  },
  uber: {
    id: 'uber',
    name: 'Uber (OSRM-Schätzung + Universal Deeplink)',
    modes: ['car', 'shared'],
    status: 'live-deeplink',
    getEstimate: getUberEstimate,
  },
};

function formatPlannedClock(dateTimeStr, offsetMin = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dateTimeStr || '');
  if (!m) return null;
  const totalMin = Number(m[4]) * 60 + Number(m[5]) + offsetMin;
  const norm = ((totalMin % 1440) + 1440) % 1440;
  const hh = String(Math.floor(norm / 60)).padStart(2, '0');
  const mm = String(norm % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function applyTimeWindowLabel(routes, timeMode, dateTime) {
  if (!dateTime || timeMode === 'now') return routes;
  return routes.map((r) => {
    if (r.isPublicTransit) return r;
    const dur = Math.max(1, Number(r.durationMin) || 10);
    if (timeMode === 'arr') {
      const startClock = formatPlannedClock(dateTime, -dur);
      const arrClock = formatPlannedClock(dateTime, 0);
      if (startClock && arrClock) {
        return { ...r, departure: `Spätestens ${startClock} los → ${arrClock}` };
      }
    } else if (timeMode === 'dep') {
      const depClock = formatPlannedClock(dateTime, 0);
      const arrClock = formatPlannedClock(dateTime, dur);
      if (depClock && arrClock) {
        return { ...r, departure: `${depClock} → ${arrClock}` };
      }
    }
    return r;
  });
}

import { fetchStreetRoute } from './streetRouter.js';

export async function buildWalkOnlyResult(from, to, distanceMeters, maxWalkMeters) {
  const routed =
    from?.coords && to?.coords ? await fetchStreetRoute('foot', from.coords, to.coords, 2000) : null;
  const walkMeters = Math.max(10, Math.round(routed?.distanceM || distanceMeters));
  const walkMin = Math.max(
    1,
    routed ? Math.round(routed.durationSec / 60) : Math.round(walkMeters / 75)
  );
  const walkPath =
    routed?.path?.length >= 2 ? routed.path : [from.coords, to.coords].filter(Boolean);
  const distText =
    walkMeters >= 1000
      ? `${(walkMeters / 1000).toFixed(2).replace('.', ',')} km`
      : `${walkMeters} m`;

  const route = {
    id: `walk-only-${from.id}-${to.id}`,
    source: 'walk-only',
    category: 'fastest',
    badge: `Laufbar (≤ ${maxWalkMeters >= 1000 ? `${(maxWalkMeters / 1000).toFixed(1).replace('.', ',')} km` : `${maxWalkMeters} m`})`,
    name: `Zu Fuß (${distText})`,
    providers: ['Fußweg'],
    durationMin: walkMin,
    priceEur: 0,
    transfers: 0,
    accessible: true,
    co2Grams: 0,
    departure: `Direkt loslaufen · ${distText}`,
    color: '#475569',
    isWalkOnly: true,
    steps: [
      {
        mode: 'walk',
        label: `${distText} (${walkMin} Min) zu Fuß bis ${to.shortName || to.name || 'Ziel'}`,
        provider: 'Fußweg',
        durationMin: walkMin,
        priceEur: 0,
        fromCoords: from.coords || null,
        toCoords: to.coords || null,
        path: walkPath,
      },
    ],
    path: walkPath,
  };

  return {
    walkOnly: true,
    walkDistanceMeters: walkMeters,
    maxWalkMeters,
    routes: [route],
    disruption: null,
  };
}

function haversineKm(c1, c2) {
  if (!c1 || !c2 || c1.length < 2 || c2.length < 2) return 2.5;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Kombiniert Live-GBFS-2.3-Fahrzeuge (VRNnextbike & Dott), OSRM/Uber & SWK-Notfall-Alternativen.
 */
export function buildMultimodalComplements(
  from,
  to,
  transitRoutes = [],
  uberData = null,
  gbfsData = null,
  excludedModes = new Set()
) {
  const fromCoord = from?.coords;
  const toCoord = to?.coords;
  const distKm = uberData?.distanceKm || Math.max(0.6, haversineKm(fromCoord, toCoord));

  const uberTotalMin = uberData?.totalDurationMin || Math.max(7, Math.round((distKm / 30) * 60) + 5);
  const uberDriveMin = uberData?.driveMin || Math.max(3, uberTotalMin - 5);
  const uberWaitMin = uberData?.waitMin || 5;
  const uberPrice = uberData?.priceEur || Number((2.5 + 1.9 * distKm).toFixed(2));
  const sharedPrice = uberData?.sharedPriceEur || Number((uberPrice / 3.5).toFixed(2));

  const directPath =
    uberData?.path && uberData.path.length >= 2
      ? uberData.path
      : fromCoord && toCoord
      ? [fromCoord, toCoord]
      : [];

  const baselineTransitMin = transitRoutes[0]?.durationMin || Math.max(12, Math.round(distKm * 5));
  const waitDurationMin = baselineTransitMin + 22;

  const extraRoutes = [];

  // Live GBFS 2.3/3.0 Routes (VRNnextbike, Dott E-Scooter, stadtmobil Carsharing)
  // Wenn echte OSRM-Pkw-Daten vorliegen, übernimmt stadtmobil exakt die reale Pkw-Fahrzeit & Straßenroute
  if (gbfsData?.routes?.length > 0) {
    const syncedGbfs = gbfsData.routes.map((r) => {
      const hasRealCarPath = (r.steps?.[1]?.path?.length || 0) > 2;
      if (r.source === 'gbfs-3.0' && !hasRealCarPath && uberData?.driveMin && uberData?.distanceKm) {
        const walkStep = r.steps?.[0];
        const walkMin = walkStep?.durationMin || 2;
        const totalMin = walkMin + uberData.driveMin;
        const hours = Math.max(1, Math.ceil(totalMin / 60));
        const priceEur = Number((hours * 2.9 + uberData.distanceKm * 0.29).toFixed(2));
        const distLabel = uberData.distanceKm.toFixed(1).replace('.', ',');
        return {
          ...r,
          durationMin: totalMin,
          priceEur,
          steps: [
            walkStep,
            {
              ...r.steps[1],
              label: `stadtmobil Carsharing (${distLabel} km via OSRM) bis ${to?.shortName || 'Ziel'}`,
              durationMin: uberData.driveMin,
              priceEur,
              path: uberData.path?.length >= 2 ? uberData.path : r.steps[1]?.path,
            },
          ].filter(Boolean),
          path: uberData.path?.length >= 2 ? uberData.path : r.path,
        };
      }
      return r;
    });
    extraRoutes.push(...syncedGbfs);
  }

  // OSRM + Uber Deeplink Route (only if Uber not excluded)
  if (!excludedModes.has('uber') && uberData?.uberRoute) {
    extraRoutes.push(uberData.uberRoute);
  }

  // Enrich GBFS disruption alternatives with live timeSavedMin vs waiting
  const gbfsAlternatives = (gbfsData?.alternatives || []).map((alt) => ({
    ...alt,
    timeSavedMin: Math.max(2, waitDurationMin - alt.durationMin),
  }));

  const uberAlternatives = excludedModes.has('uber')
    ? []
    : [
        {
          id: 'dyn-alt-uber-shared',
          type: 'shared-ride',
          badge: 'Uber Shared · 3 Mitfahrer',
          name: `Uber Shared Ride → ${to?.shortName || 'Ziel'}`,
          provider: 'Uber (Deeplink)',
          durationMin: uberTotalMin,
          timeSavedMin: Math.max(5, waitDurationMin - uberTotalMin),
          priceEur: sharedPrice,
          normalPriceEur: uberPrice,
          priceDisclaimer: 'Geschätzt – Live-Preis in der Uber-App',
          seatsTaken: 3,
          seatsTotal: 4,
          accessible: true,
          pickupInfo: `~${uberWaitMin} Min Wartezeit + ${uberDriveMin} Min Fahrt (${distKm.toFixed(1).replace('.', ',')} km) · 3 Mitfahrer gefunden`,
          color: '#042449',
          bookingType: 'deeplink',
          deeplinkUrl: uberData?.deeplinkUrl,
          deeplinkLabel: 'In Uber öffnen',
          steps: [
            {
              mode: 'shared',
              label: `Uber Shared (${distKm.toFixed(1).replace('.', ',')} km via OSRM) mit 3 Mitfahrern`,
              provider: 'Uber',
              durationMin: uberTotalMin,
              priceEur: sharedPrice,
              path: directPath,
            },
          ],
          path: directPath,
        },
        {
          id: 'dyn-alt-uber-direct',
          type: 'uber',
          badge: 'UberX Direkt',
          name: `UberX Direktfahrt (${distKm.toFixed(1).replace('.', ',')} km)`,
          provider: 'Uber (Deeplink)',
          durationMin: uberTotalMin,
          timeSavedMin: Math.max(5, waitDurationMin - uberTotalMin),
          priceEur: uberPrice,
          priceDisclaimer: 'Geschätzt – Live-Preis in der Uber-App',
          accessible: true,
          pickupInfo: `~${uberWaitMin} Min Fahrer-Wartezeit + ${uberDriveMin} Min Fahrzeit (OSRM)`,
          color: '#334155',
          bookingType: 'deeplink',
          deeplinkUrl: uberData?.deeplinkUrl,
          deeplinkLabel: 'In Uber buchen',
          steps: [
            {
              mode: 'car',
              label: `UberX direkt ab ${from?.shortName || 'Start'} bis ${to?.shortName || 'Ziel'}`,
              provider: 'Uber',
              durationMin: uberTotalMin,
              priceEur: uberPrice,
              path: directPath,
            },
          ],
          path: directPath,
        },
      ];

  const disruption = {
    headline: `${transitRoutes[0]?.name || 'ÖPNV-Verbindung'} hat +22 Min Verspätung`,
    reason: `Live-Ausgleich für ${from?.shortName || 'Start'} → ${to?.shortName || 'Ziel'} · Nächste reguläre Verbindung erst in ${waitDurationMin} Min am Ziel.`,
    waitDurationMin,
    affectedUsersCount: Math.min(32, Math.max(8, Math.round(distKm * 5) + 9)),
    alternatives: [
      ...uberAlternatives,
      ...gbfsAlternatives,
      {
        id: 'dyn-alt-accessible',
        type: 'accessible-taxi',
        badge: 'Barrierefrei · Mobilitätsgarantie',
        name: 'Barrierefreies Taxi (VRN-/DB-Garantie)',
        provider: 'Taxi KL · VRN-/DB-Mobilitätsgarantie',
        durationMin: uberDriveMin + 4,
        timeSavedMin: Math.max(4, waitDurationMin - (uberDriveMin + 4)),
        priceEur: Number((4.2 + distKm * 2.3).toFixed(2)),
        priceDisclaimer:
          'Richtpreis (Vorlage) – bei ≥ 20 Min Verspätung/Ausfall über VRN-/DB-Mobilitätsgarantie erstattungsfähig',
        accessible: true,
        pickupInfo: 'Rollstuhlgerecht · Direktabholung an deinem Startpunkt',
        color: '#0284c7',
        steps: [
          {
            mode: 'taxi',
            label: `Barrierefreies Taxi (${distKm.toFixed(1).replace('.', ',')} km) bis ${to?.shortName || 'Ziel'}`,
            provider: 'Taxi KL',
            durationMin: uberDriveMin + 4,
            priceEur: Number((4.2 + distKm * 2.3).toFixed(2)),
            path: directPath,
          },
        ],
        path: directPath,
      },
    ],
  };

  return { extraRoutes, disruption };
}

function normalizeLineFingerprint(name = '') {
  return String(name)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ') // Zugnummern wie (4114) entfernen
    .replace(
      /\b(bus|swk|vrn|linie|r-bahn|rbahn|s-bahn|sbahn|regionalzug|nahverkehrszug|stadtbus|regionalbus|expressbus|rufbus|ast)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Führt VRN- und Transitous-ÖPNV-Verbindungen dedupliziert zusammen
 * (bevorzugt VRN bei identischer Abfahrt wegen lokaler SWK-Echtzeit).
 */
export function mergeTransitJourneys(vrnJourneys = [], transitousJourneys = []) {
  const merged = [];
  const seen = new Set();

  for (const j of [...vrnJourneys, ...transitousJourneys]) {
    const depBucket = j.departureTs ? Math.round(j.departureTs / 180000) : 0; // 3-Min-Fenster
    const lineKey = normalizeLineFingerprint(j.name);
    // Auch Nachbar-Buckets prüfen, da Transitous ggf. 1–3 Min Vorlauf-Fußweg vor der Abfahrt hat
    const isDuplicate =
      seen.has(`${lineKey}|${depBucket}`) ||
      seen.has(`${lineKey}|${depBucket - 1}`) ||
      seen.has(`${lineKey}|${depBucket + 1}`);
    if (isDuplicate) continue;
    seen.add(`${lineKey}|${depBucket}`);
    merged.push(j);
  }

  return merged;
}

/**
 * Filtert Routen nach maxWalkMeters, ohne jemals alle Bus-/Bahn-Verbindungen
 * wegen Uber/Scooter (0 Min Fußweg) stumm auszublenden.
 */
export function finalizeTripRoutes(
  { intermodalChains = [], transitJourneys = [], extraRoutes = [] },
  maxWalkMeters,
  timeMode,
  dateTime
) {
  const maxWalkMinAllowed = Math.max(2, Math.ceil(maxWalkMeters / 75));

  const getMaxWalkLegMin = (r) =>
    (r.steps || [])
      .filter((s) => s.mode === 'walk')
      .reduce((max, s) => Math.max(max, Number(s.durationMin) || 0), 0);

  const getTotalWalkMin = (r) =>
    (r.steps || [])
      .filter((s) => s.mode === 'walk')
      .reduce((sum, s) => sum + (Number(s.durationMin) || 0), 0);

  // 1) ÖPNV-Verbindungen: zuerst strikt im Gehzeit-Limit (pro Fußweg-Abschnitt),
  //    falls weniger als 3 passen, die besten ÖPNV-Verbindungen trotzdem behalten!
  const transitWithin = transitJourneys.filter((r) => getMaxWalkLegMin(r) <= maxWalkMinAllowed);
  let selectedTransit;
  if (transitWithin.length >= 3) {
    selectedTransit = transitWithin;
  } else {
    const fallbackPool = [...transitJourneys]
      .sort((a, b) => {
        const wA = getTotalWalkMin(a);
        const wB = getTotalWalkMin(b);
        if (wA !== wB) return wA - wB;
        return a.durationMin - b.durationMin;
      })
      .slice(0, 4);
    const ids = new Set(transitWithin.map((r) => r.id));
    selectedTransit = [...transitWithin, ...fallbackPool.filter((r) => !ids.has(r.id))];
  }

  // 2) Extra-Routen (GBFS, Uber) nach Gehzeit filtern, falls welche im Limit liegen
  const extraWithin = extraRoutes.filter((r) => getMaxWalkLegMin(r) <= maxWalkMinAllowed + 1);
  const selectedExtra = extraWithin.length > 0 ? extraWithin : extraRoutes;

  const rawAll = applyTimeWindowLabel(
    [...intermodalChains, ...selectedTransit, ...selectedExtra],
    timeMode,
    dateTime
  );

  return rawAll.sort((a, b) => {
    const depA = a.departureTs ?? Date.now();
    const depB = b.departureTs ?? Date.now();
    if (depA !== depB) return depA - depB;
    return a.durationMin - b.durationMin;
  });
}
