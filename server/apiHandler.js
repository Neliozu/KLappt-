/**
 * Gemeinsame API-Logik für lokale Entwicklung (Vite-Plugin) und Produktion
 * (Cloudflare Pages Function). Beide rufen nur noch `handleApiRequest` auf –
 * es gibt also genau EINE Stelle, an der sich das Verhalten der API ändert.
 */
import {
  PROVIDERS,
  applyTimeWindowLabel,
  buildMultimodalComplements,
  buildWalkOnlyResult,
  finalizeTripRoutes,
  mergeTransitJourneys,
} from './providers/registry.js';
import { KL_CENTER, KL_HBF_STOP_ID, USER_AGENT } from './config.js';
import { haversineMeters, isValidCoords } from './geo.js';

// Fußweg ist im Schnitt ~18 % länger als die Luftlinie
const WALK_DETOUR_FACTOR = 1.18;

export function clampString(value, maxLen = 120) {
  return String(value ?? '').trim().slice(0, maxLen);
}

export function clampInt(value, fallback, min, max) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function json(payload, status = 200, cacheSeconds = 0) {
  return { status, payload, cacheSeconds };
}

/* ------------------------------------------------------------------ */
/* Reverse-Geocoding (Nominatim) mit Cache + Drosselung               */
/* ------------------------------------------------------------------ */

const NOMINATIM_MIN_INTERVAL_MS = 1100; // Nutzungsregel: max. 1 Anfrage/Sekunde
const NOMINATIM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const nominatimCache = new Map();
let lastNominatimRequestTs = 0;

function coordinateFallback(lat, lng) {
  return {
    name: `Standort (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    shortName: 'Mein Standort',
    lat,
    lng,
  };
}

async function reverseGeocode(lat, lng) {
  // ~11 m Raster: benachbarte Anfragen teilen sich einen Cache-Eintrag
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = nominatimCache.get(key);
  if (hit && Date.now() - hit.ts < NOMINATIM_CACHE_TTL_MS) {
    return { ...hit.value, lat, lng };
  }

  // Lieber kurz auf den Koordinaten-Fallback ausweichen als gesperrt zu werden
  if (Date.now() - lastNominatimRequestTs < NOMINATIM_MIN_INTERVAL_MS) {
    return coordinateFallback(lat, lng);
  }
  lastNominatimRequestTs = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=de`,
      { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal }
    );
    if (!res.ok) return coordinateFallback(lat, lng);
    const nom = await res.json();
    const a = nom.address || {};
    const street = [a.road || a.pedestrian || a.footway || a.neighbourhood, a.house_number]
      .filter(Boolean)
      .join(' ');
    const city = a.city || a.town || a.village || a.municipality || '';
    const value = {
      name: [street, city].filter(Boolean).join(', ') || nom.display_name || 'Aktueller Standort',
      shortName: street || city || 'Mein Standort',
    };
    if (nominatimCache.size > 500) nominatimCache.clear();
    nominatimCache.set(key, { ts: Date.now(), value });
    return { ...value, lat, lng };
  } catch {
    return coordinateFallback(lat, lng);
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Störungen                                                          */
/* ------------------------------------------------------------------ */

const DISRUPTION_STOPS = [
  [KL_HBF_STOP_ID, 35], // Hbf
  ['de:07312:91291', 25], // Stiftsplatz
  ['de:07312:91311', 20], // Universität
  ['de:07312:9085', 15], // Einsiedlerhof
];
const DISRUPTIONS_CACHE_MS = 25_000;
let disruptionsCache = { ts: 0, payload: null };

export function selectDisruptions(railItems = [], vrnDeps = []) {
  const vrnIssues = vrnDeps.filter((dep) => {
    if (dep.mode === 'train') return dep.cancelled || dep.delayMin >= 20;
    return dep.cancelled || dep.delayMin >= 10; // Bus / Tram
  });

  const seen = new Set();
  const issues = [];
  for (const dep of [...railItems, ...vrnIssues]) {
    const key = `${dep.mode}|${dep.line}|${dep.destination}|${dep.plannedTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(dep);
  }

  issues.sort((a, b) => {
    if (Boolean(a.cancelled) !== Boolean(b.cancelled)) return a.cancelled ? -1 : 1;
    return (b.delayMin || 0) - (a.delayMin || 0);
  });
  return issues.slice(0, 20);
}

async function getDisruptions() {
  if (disruptionsCache.payload && Date.now() - disruptionsCache.ts < DISRUPTIONS_CACHE_MS) {
    return disruptionsCache.payload;
  }

  const [railRes, ...vrnResults] = await Promise.allSettled([
    PROVIDERS.trains.getDisruptionsKL(),
    ...DISRUPTION_STOPS.map(([stopId, limit]) => PROVIDERS.vrn.getDepartures(stopId, limit)),
  ]);

  const railData = railRes.status === 'fulfilled' ? railRes.value : { checkedCount: 0, items: [] };
  const vrnDeps = vrnResults.flatMap((r) => (r.status === 'fulfilled' ? r.value || [] : []));

  const payload = {
    fetchedAt: new Date().toISOString(),
    checkedCount: (railData.checkedCount || 0) + vrnDeps.length,
    disruptions: selectDisruptions(railData.items || [], vrnDeps),
  };
  disruptionsCache = { ts: Date.now(), payload };
  return payload;
}

/* ------------------------------------------------------------------ */
/* Routen                                                             */
/* ------------------------------------------------------------------ */

export function parseTripParams(searchParams) {
  const rawTimeMode = clampString(searchParams.get('timeMode'), 10);
  const fromLat = Number(searchParams.get('fromLat'));
  const fromLng = Number(searchParams.get('fromLng'));
  const toLat = Number(searchParams.get('toLat'));
  const toLng = Number(searchParams.get('toLng'));

  return {
    fromId: clampString(searchParams.get('from'), 120),
    toId: clampString(searchParams.get('to'), 120),
    fromName: clampString(searchParams.get('fromName'), 120) || 'Start',
    toName: clampString(searchParams.get('toName'), 120) || 'Ziel',
    fromCoords: isValidCoords(fromLat, fromLng) ? [fromLat, fromLng] : null,
    toCoords: isValidCoords(toLat, toLng) ? [toLat, toLng] : null,
    accessible: searchParams.get('accessible') === '1',
    timeMode: rawTimeMode === 'dep' || rawTimeMode === 'arr' ? rawTimeMode : 'now',
    dateTime: clampString(searchParams.get('dateTime'), 32),
    excludedModes: new Set(
      clampString(searchParams.get('exclude'), 80)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    ),
    maxWalkMeters: clampInt(searchParams.get('maxWalkMeters'), 350, 150, 1500),
  };
}

async function walkOnlyResponse(from, to, distM, maxWalkMeters, timeMode, dateTime) {
  const walkOnly = await buildWalkOnlyResult(from, to, distM, maxWalkMeters);
  return json({
    source: 'walk-only',
    fetchedAt: new Date().toISOString(),
    from,
    to,
    ...walkOnly,
    routes: applyTimeWindowLabel(walkOnly.routes, timeMode, dateTime),
  });
}

async function getTrips(searchParams) {
  const p = parseTripParams(searchParams);
  const { timeMode, dateTime, excludedModes, maxWalkMeters, accessible } = p;

  if (!p.fromId || !p.toId) {
    return json({ error: 'from and to parameters are required' }, 400);
  }

  const initialFrom = { id: p.fromId, shortName: p.fromName, coords: p.fromCoords };
  const initialTo = { id: p.toId, shortName: p.toName, coords: p.toCoords };
  const haveCoords = Boolean(initialFrom.coords && initialTo.coords);
  const transitExcluded = excludedModes.has('bus') && excludedModes.has('train');

  // Strikte Laufbar-Regel: Ist die Strecke <= maxWalkMeters, wird NUR Laufen angezeigt
  if (haveCoords) {
    const estWalkDistM = haversineMeters(initialFrom.coords, initialTo.coords) * WALK_DETOUR_FACTOR;
    if (estWalkDistM <= maxWalkMeters) {
      return walkOnlyResponse(initialFrom, initialTo, estWalkDistM, maxWalkMeters, timeMode, dateTime);
    }
  }

  const effectiveExcludedModes = new Set(excludedModes);
  if (accessible) {
    effectiveExcludedModes.add('scooter');
    effectiveExcludedModes.add('bike');
  }

  const getTrainTrips = (from, to) =>
    PROVIDERS.trains.getTrips(from, to, 4, { timeMode, dateTime, excludedModes, accessible });

  const [vrnRes, uberRes, gbfsRes, trainsRes] = await Promise.allSettled([
    transitExcluded
      ? Promise.resolve({ journeys: [], fetchedAt: new Date().toISOString() })
      : PROVIDERS.vrn.getTrips(p.fromId, p.toId, {
          accessible,
          count: 5,
          excludedModes,
          timeMode,
          dateTime,
          maxWalkMeters,
        }),
    !excludedModes.has('uber') && haveCoords
      ? PROVIDERS.uber.getEstimate(initialFrom, initialTo)
      : Promise.resolve(null),
    haveCoords
      ? PROVIDERS.gbfs.getRoutes(initialFrom, initialTo, maxWalkMeters, effectiveExcludedModes)
      : Promise.resolve(null),
    !transitExcluded && haveCoords ? getTrainTrips(initialFrom, initialTo) : Promise.resolve([]),
  ]);

  const settled = (res, fallback) => (res.status === 'fulfilled' ? res.value ?? fallback : fallback);
  const vrnResult = settled(vrnRes, { journeys: [], fetchedAt: new Date().toISOString() });
  const vrnJourneys = Array.isArray(vrnResult.journeys) ? vrnResult.journeys : [];

  // Fehlende Koordinaten aus dem VRN-Ergebnis übernehmen. Früher wurden hier
  // feste Ersatz-Koordinaten in KL eingesetzt – das erzeugte Routen zwischen
  // falschen Orten. Jetzt gibt es stattdessen eine klare Fehlermeldung.
  const firstPath = vrnJourneys[0]?.path || [];
  const fromObj = { ...initialFrom, coords: initialFrom.coords || firstPath[0] || null };
  const toObj = { ...initialTo, coords: initialTo.coords || firstPath[firstPath.length - 1] || null };
  if (!fromObj.coords || !toObj.coords) {
    return json(
      { error: 'Start oder Ziel konnte nicht gefunden werden. Bitte anderen Ort wählen.' },
      404
    );
  }

  // Zweiter Laufbar-Check, falls die Koordinaten erst aus dem VRN-Ergebnis kamen
  if (!haveCoords) {
    const resolvedWalkDistM = haversineMeters(fromObj.coords, toObj.coords) * WALK_DETOUR_FACTOR;
    if (resolvedWalkDistM <= maxWalkMeters) {
      return walkOnlyResponse(fromObj, toObj, resolvedWalkDistM, maxWalkMeters, timeMode, dateTime);
    }
  }

  // Anbieter, die Koordinaten brauchen, jetzt nachholen (nur wenn sie vorher fehlten)
  const [uberData, gbfsData, trainRoutes] = await Promise.all([
    excludedModes.has('uber')
      ? null
      : haveCoords
      ? settled(uberRes, null)
      : PROVIDERS.uber.getEstimate(fromObj, toObj).catch(() => null),
    haveCoords
      ? settled(gbfsRes, null)
      : PROVIDERS.gbfs
          .getRoutes(fromObj, toObj, maxWalkMeters, effectiveExcludedModes)
          .catch(() => null),
    transitExcluded
      ? []
      : haveCoords
      ? settled(trainsRes, [])
      : getTrainTrips(fromObj, toObj).catch(() => []),
  ]);

  const combinedTransit = mergeTransitJourneys(vrnJourneys, trainRoutes || []);

  // Intermodale Mobilitätsketten (Scooter / Rad + Bus/Zug), falls Vor-/Nachlauf zu lang
  const intermodalChains = await PROVIDERS.gbfs
    .buildIntermodalChains(combinedTransit, fromObj, toObj, maxWalkMeters, effectiveExcludedModes)
    .catch(() => []);

  const { extraRoutes, disruption } = buildMultimodalComplements(
    fromObj,
    toObj,
    combinedTransit,
    uberData,
    gbfsData,
    excludedModes
  );

  const routes = finalizeTripRoutes(
    { intermodalChains, transitJourneys: combinedTransit, extraRoutes },
    maxWalkMeters,
    timeMode,
    dateTime
  );

  return json({
    source: 'vrn-live',
    fetchedAt: vrnResult.fetchedAt || new Date().toISOString(),
    walkOnly: false,
    maxWalkMeters,
    from: fromObj,
    to: toObj,
    gbfsMeta: gbfsData?.meta || null,
    routes,
    disruption,
  });
}

/* ------------------------------------------------------------------ */
/* Router                                                             */
/* ------------------------------------------------------------------ */

/**
 * @param {URL} url
 * @param {{ geoHint?: [number, number] | null, logError?: (err: unknown) => void }} [options]
 * @returns {Promise<{ status: number, payload: unknown, cacheSeconds: number }>}
 */
export async function handleApiRequest(url, { geoHint = null, logError = console.error } = {}) {
  const { pathname, searchParams } = url;

  try {
    if (pathname === '/api/providers') {
      const providers = Object.values(PROVIDERS).map(({ id, name, modes, status }) => ({
        id,
        name,
        modes,
        status,
      }));
      return json({ providers }, 200, 3600);
    }

    // Priorisierung: 1) GPS/Start-Koordinaten, 2) grobe Region der Anfrage (Cloudflare), 3) KL
    if (pathname === '/api/stops') {
      const q = clampString(searchParams.get('q'), 120);
      const lat = Number(searchParams.get('lat'));
      const lng = Number(searchParams.get('lng'));
      let refCoords;
      if (isValidCoords(lat, lng)) refCoords = [lat, lng];
      else if (geoHint && isValidCoords(geoHint[0], geoHint[1])) refCoords = geoHint;
      const stops = await PROVIDERS.vrn.searchStops(q, refCoords);
      return json({ query: q, stops }, 200, 60);
    }

    if (pathname === '/api/reverse-geocode') {
      const lat = Number(searchParams.get('lat'));
      const lng = Number(searchParams.get('lng'));
      if (!isValidCoords(lat, lng)) return json({ error: 'Valid lat and lng are required' }, 400);
      return json(await reverseGeocode(lat, lng));
    }

    if (pathname === '/api/departures') {
      const stopId = clampString(searchParams.get('stopId'), 120);
      const mode = clampString(searchParams.get('mode'), 20) === 'trains' ? 'trains' : 'all';
      const limit = clampInt(searchParams.get('limit'), 16, 1, 50);
      if (!stopId) return json({ error: 'stopId is required' }, 400);

      if (mode === 'trains') {
        const railResult = await PROVIDERS.trains.getDepartures(stopId, limit);
        return json({
          stopId,
          mode,
          source: 'transitous-rail',
          stationName: railResult.stationName,
          isFallbackStation: railResult.isFallbackStation,
          fetchedAt: new Date().toISOString(),
          departures: railResult.departures,
        });
      }

      let departures = [];
      let stationName = null;
      let isFallbackStation = false;
      try {
        departures = await PROVIDERS.vrn.getDepartures(stopId, limit);
      } catch {
        departures = [];
      }

      // Private Adresse oder Haltestelle ohne Abfahrten → KL Hbf anzeigen (wird im UI markiert)
      if (departures.length === 0 && stopId !== KL_HBF_STOP_ID) {
        departures = await PROVIDERS.vrn.getDepartures(KL_HBF_STOP_ID, limit);
        stationName = 'Kaiserslautern, Hbf';
        isFallbackStation = true;
      }

      return json({
        stopId,
        mode,
        source: 'vrn-live',
        stationName,
        isFallbackStation,
        fetchedAt: new Date().toISOString(),
        departures,
      });
    }

    if (pathname === '/api/disruptions') {
      return json(await getDisruptions(), 200, 20);
    }

    if (pathname === '/api/gbfs/vehicles') {
      const lat = Number(searchParams.get('lat'));
      const lng = Number(searchParams.get('lng'));
      const center = isValidCoords(lat, lng) ? [lat, lng] : KL_CENTER;
      return json(await PROVIDERS.gbfs.getMapVehicles(center, 45), 200, 30);
    }

    if (pathname === '/api/trips') {
      return await getTrips(searchParams);
    }

    return json({ error: 'Unknown API endpoint' }, 404);
  } catch (err) {
    logError('[klappt-api]', pathname, err);
    return json({ error: 'Live-API vorübergehend nicht erreichbar' }, 502);
  }
}

export function cacheControlHeader(cacheSeconds) {
  return cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : 'no-store';
}
