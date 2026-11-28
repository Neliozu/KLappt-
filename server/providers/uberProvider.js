const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

const DRIVER_WAIT_MIN = 5; // Pauschale 4–6 Min Wartezeit für Fahrer
const BASE_FARE_EUR = 2.5;
const PER_KM_EUR = 1.9;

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

export function buildUberDeeplink(from, to) {
  const [fromLat, fromLng] = from.coords;
  const [toLat, toLng] = to.coords;
  const params = new URLSearchParams({
    action: 'setPickup',
    'pickup[latitude]': String(fromLat),
    'pickup[longitude]': String(fromLng),
    'pickup[nickname]': from.shortName || from.name || 'Start',
    'dropoff[latitude]': String(toLat),
    'dropoff[longitude]': String(toLng),
    'dropoff[nickname]': to.shortName || to.name || 'Ziel',
  });
  return `https://m.uber.com/ul/?${params.toString()}`;
}

export async function getUberEstimate(from, to) {
  const fromCoords = from?.coords;
  const toCoords = to?.coords;
  if (!fromCoords || !toCoords) return null;

  let distanceKm = Math.max(0.5, haversineKm(fromCoords, toCoords) * 1.25);
  let driveMin = Math.max(3, Math.round((distanceKm / 32) * 60));
  let path = [fromCoords, toCoords];
  let routingSource = 'fallback';

  try {
    const url = `${OSRM_BASE}/${fromCoords[1]},${fromCoords[0]};${toCoords[1]},${toCoords[0]}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const route = data.routes?.[0];
      if (route) {
        distanceKm = Math.max(0.3, route.distance / 1000);
        driveMin = Math.max(2, Math.round(route.duration / 60));
        if (Array.isArray(route.geometry?.coordinates) && route.geometry.coordinates.length >= 2) {
          const coords = route.geometry.coordinates;
          const step = coords.length > 120 ? Math.ceil(coords.length / 90) : 1;
          path = [];
          for (let i = 0; i < coords.length; i += step) {
            path.push([Number(coords[i][1]), Number(coords[i][0])]);
          }
          const last = coords[coords.length - 1];
          path.push([Number(last[1]), Number(last[0])]);
        }
        routingSource = 'osrm';
      }
    }
  } catch {
    // Graceful fallback to Haversine estimate if OSRM is unreachable
  }

  const totalDurationMin = driveMin + DRIVER_WAIT_MIN;
  const priceEur = Number((BASE_FARE_EUR + PER_KM_EUR * distanceKm).toFixed(2));
  const sharedSeats = 4;
  const sharedPriceEur = Number((priceEur / 3.5).toFixed(2));
  const deeplinkUrl = buildUberDeeplink(from, to);
  const distLabel = `${distanceKm.toFixed(1).replace('.', ',')} km`;

  const uberRoute = {
    id: `uber-osrm-${from.id}-${to.id}`,
    source: `uber-${routingSource}`,
    category: 'comfortable',
    badge: 'Uber · Direktfahrt',
    name: `UberX (${distLabel})`,
    providers: ['Uber'],
    durationMin: totalDurationMin,
    driveMin,
    waitMin: DRIVER_WAIT_MIN,
    distanceKm: Number(distanceKm.toFixed(2)),
    priceEur,
    priceDisclaimer: 'Geschätzt – Live-Preis in der Uber-App',
    transfers: 0,
    accessible: true,
    co2Grams: Math.round(distanceKm * 135),
    departure: `~${DRIVER_WAIT_MIN} Min Wartezeit + ${driveMin} Min Fahrt`,
    departureTs: Date.now() + DRIVER_WAIT_MIN * 60000,
    color: '#0f172a',
    bookingType: 'deeplink',
    deeplinkUrl,
    deeplinkLabel: 'In Uber buchen',
    steps: [
      {
        mode: 'walk',
        label: `Abholung an ${from.shortName || 'Start'} (~${DRIVER_WAIT_MIN} Min Fahrer-Wartezeit)`,
        provider: 'Uber',
        durationMin: DRIVER_WAIT_MIN,
        priceEur: 0,
      },
      {
        mode: 'car',
        label: `UberX Direktfahrt (${distLabel} via OSRM) bis ${to.shortName || 'Ziel'}`,
        provider: 'Uber',
        durationMin: driveMin,
        priceEur,
      },
    ],
    path,
  };

  return {
    distanceKm: Number(distanceKm.toFixed(2)),
    driveMin,
    waitMin: DRIVER_WAIT_MIN,
    totalDurationMin,
    priceEur,
    sharedPriceEur,
    sharedSeats,
    deeplinkUrl,
    routingSource,
    path,
    uberRoute,
  };
}
