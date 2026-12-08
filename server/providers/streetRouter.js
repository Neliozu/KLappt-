import { USER_AGENT } from '../config.js';
const FOSSGIS_PROFILES = {
  foot: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  bike: 'https://routing.openstreetmap.de/routed-bike/route/v1/bike',
  car: 'https://routing.openstreetmap.de/routed-car/route/v1/driving',
};

const OSRM_CAR_FALLBACK = 'https://router.project-osrm.org/route/v1/driving';
const ROUTE_CACHE = new Map();
const CACHE_TTL_MS = 300_000; // 5 Minuten

function downsampleGeoJsonCoords(coords, maxPoints = 90) {
  if (!Array.isArray(coords) || coords.length < 2) return [];
  const step = coords.length > maxPoints ? Math.ceil(coords.length / maxPoints) : 1;
  const out = [];
  for (let i = 0; i < coords.length; i += step) {
    out.push([Number(coords[i][1]), Number(coords[i][0])]);
  }
  const last = coords[coords.length - 1];
  const lastPt = [Number(last[1]), Number(last[0])];
  const prev = out[out.length - 1];
  if (!prev || prev[0] !== lastPt[0] || prev[1] !== lastPt[1]) {
    out.push(lastPt);
  }
  return out;
}

async function queryOsrmUrl(url, timeoutMs = 2600) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route || !Array.isArray(route.geometry?.coordinates) || route.geometry.coordinates.length < 2) {
      return null;
    }
    return {
      distanceM: Math.max(10, Math.round(route.distance || 0)),
      durationSec: Math.max(30, Math.round(route.duration || 60)),
      path: downsampleGeoJsonCoords(route.geometry.coordinates, 90),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Liefert echte OSM-Straßen-, Radweg- oder Fußweg-Geometrien (FOSSGIS OSRM + Fallback).
 * @param {'foot'|'bike'|'car'} profile
 * @param {[number, number]} fromCoords [lat, lng]
 * @param {[number, number]} toCoords [lat, lng]
 */
export async function fetchStreetRoute(profile, fromCoords, toCoords, timeoutMs = 2600) {
  if (
    !Array.isArray(fromCoords) ||
    !Array.isArray(toCoords) ||
    fromCoords.length < 2 ||
    toCoords.length < 2
  ) {
    return null;
  }

  // Bei winziger Distanz (< 15m) direkt verbinden ohne API-Call
  const dLat = Math.abs(fromCoords[0] - toCoords[0]);
  const dLon = Math.abs(fromCoords[1] - toCoords[1]);
  if (dLat < 0.00012 && dLon < 0.00018) {
    return {
      distanceM: 15,
      durationSec: 20,
      path: [fromCoords, toCoords],
      source: 'direct-short',
    };
  }

  const key = `${profile}:${fromCoords[0].toFixed(4)},${fromCoords[1].toFixed(4)}->${toCoords[0].toFixed(4)},${toCoords[1].toFixed(4)}`;
  const hit = ROUTE_CACHE.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return hit.value;
  }

  const coordStr = `${fromCoords[1]},${fromCoords[0]};${toCoords[1]},${toCoords[0]}`;
  const baseUrl = FOSSGIS_PROFILES[profile] || FOSSGIS_PROFILES.foot;

  let result = await queryOsrmUrl(
    `${baseUrl}/${coordStr}?overview=full&geometries=geojson`,
    timeoutMs
  );
  let source = 'fossgis-osrm';

  if (!result && profile === 'car') {
    result = await queryOsrmUrl(
      `${OSRM_CAR_FALLBACK}/${coordStr}?overview=full&geometries=geojson`,
      timeoutMs
    );
    source = 'osrm';
  }

  if (result) {
    const value = { ...result, source };
    if (ROUTE_CACHE.size > 200) ROUTE_CACHE.clear();
    ROUTE_CACHE.set(key, { ts: Date.now(), value });
    return value;
  }

  return null;
}

export function flattenStepPaths(steps = [], fallbackPath = []) {
  const flat = [];
  for (const st of steps) {
    if (Array.isArray(st.path) && st.path.length >= 2) {
      for (const pt of st.path) {
        flat.push(pt);
      }
    }
  }
  return flat.length >= 2 ? flat : fallbackPath;
}
