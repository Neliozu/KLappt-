export function formatEuro(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '–';
  return `${n.toFixed(2).replace('.', ',')} €`;
}

/** Preis mit „ca.“ – alle Preise außer 0 € sind Schätzungen. */
export function formatEstimatedPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '–';
  if (n === 0) return '0,00 €';
  return `ca. ${formatEuro(n)}`;
}

export function formatDistance(meters) {
  const m = Number(meters) || 0;
  return m >= 1000 ? `${(m / 1000).toFixed(2).replace('.', ',')} km` : `${Math.round(m)} m`;
}

export function getCurrentLocalDateTimeInput(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function formatClockNow() {
  return new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
