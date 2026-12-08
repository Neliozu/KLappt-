export function isValidCoords(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/** Luftlinie in Metern; null bei fehlenden Koordinaten. */
export function haversineMeters(c1, c2) {
  if (!Array.isArray(c1) || !Array.isArray(c2) || c1.length < 2 || c2.length < 2) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Luftlinie in Kilometern; `fallbackKm` bei fehlenden Koordinaten. */
export function haversineKm(c1, c2, fallbackKm = 2.5) {
  const m = haversineMeters(c1, c2);
  return m === null ? fallbackKm : m / 1000;
}
