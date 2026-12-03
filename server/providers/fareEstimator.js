/**
 * Einheitliche VRN- / Nahverkehrs-Tarifschätzung (2025/2026) für VRN & Transitous.
 */
export function estimateTransitFareEur(distanceKm, isLongDistance = false) {
  if (isLongDistance) {
    if (distanceKm <= 60) return 19.9;
    return Number(Math.min(89.9, Math.max(19.9, distanceKm * 0.28)).toFixed(2));
  }
  if (distanceKm <= 2.0) return 2.1; // VRN Kurzstrecke
  if (distanceKm <= 10) return 3.2; // VRN Stadtgebiet KL (Preisstufe 2)
  if (distanceKm <= 22) return 5.4; // VRN Regional (Preisstufe 3–4)
  if (distanceKm <= 40) return 9.8; // VRN / Nahverkehr (Preisstufe 5–6)
  if (distanceKm <= 65) return 15.2; // VRN / Nahverkehr (Preisstufe 7, z. B. KL–Mannheim)
  return 19.9;
}
