/**
 * Supabase (~230 KB) wird erst geladen, wenn es gebraucht wird:
 * bei einer bestehenden Anmeldung, einem Login-/Passwort-Link oder sobald
 * Konto bzw. Fahrgemeinschaften geöffnet werden. Anonyme Besucher, die nur
 * Verbindungen suchen, laden es nie.
 */
let supabasePromise = null;

export function loadSupabase() {
  if (!supabasePromise) {
    supabasePromise = import('./supabase').then((m) => m.supabase);
  }
  return supabasePromise;
}

export function hasStoredSupabaseSession() {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i) || '';
      if (key.startsWith('sb-') && key.endsWith('-auth-token')) return true;
    }
  } catch {
    // Kein Zugriff auf localStorage → wie „keine Sitzung“ behandeln
  }
  return false;
}

export function urlContainsAuthCallback() {
  if (typeof window === 'undefined') return false;
  const { hash, search } = window.location;
  return /access_token=|type=recovery|error_description=/.test(hash) || /[?&]code=/.test(search);
}
