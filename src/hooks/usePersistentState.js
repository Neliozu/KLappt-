import { useEffect, useState } from 'react';
import { readLegacyFlag, readLegacyString, readStorage, writeStorage } from '../lib/storage';

/** JSON-Wert, der in localStorage gespiegelt wird. */
export function usePersistentJson(key, initialValue) {
  const [value, setValue] = useState(() => readStorage(key, initialValue));
  useEffect(() => {
    writeStorage(key, value);
  }, [key, value]);
  return [value, setValue];
}

/** Boolean, kompatibel mit dem alten '1'/'0'-Format. */
export function usePersistentFlag(key, initialValue = false) {
  const [value, setValue] = useState(() => readLegacyFlag(key, initialValue));
  useEffect(() => {
    try {
      localStorage.setItem(key, value ? '1' : '0');
    } catch {
      // Speichern nicht möglich (z. B. privater Modus) – Wert gilt nur für diese Sitzung
    }
  }, [key, value]);
  return [value, setValue];
}

/** String, kompatibel mit dem alten Rohtext-Format. */
export function usePersistentString(key, initialValue = '') {
  const [value, setValue] = useState(() => readLegacyString(key, initialValue));
  useEffect(() => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // siehe oben
    }
  }, [key, value]);
  return [value, setValue];
}
