/**
 * Kleine Helfer für localStorage. Im privaten Modus oder bei vollem Speicher
 * wirft der Browser Fehler – die App soll dann einfach ohne Speicherung weiterlaufen.
 */
export function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Liest ältere Einträge, die noch als '1'/'0' statt JSON gespeichert wurden. */
export function readLegacyFlag(key, fallback = false) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export function readLegacyString(key, fallback = '') {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    // Ältere Versionen speicherten den Namen als nackten String, neuere als JSON
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === 'string' ? parsed : raw;
    } catch {
      return raw;
    }
  } catch {
    return fallback;
  }
}
