import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readStorage, writeStorage } from '../lib/storage';
import { hasStoredSupabaseSession, loadSupabase, urlContainsAuthCallback } from '../lib/supabaseLazy';

const LOCAL_TRIPS_KEY = 'klappt_saved_trips';
const PROFILE_SYNC_DEBOUNCE_MS = 600;

function mapTripRow(t) {
  return {
    id: t.booking_code,
    dbId: t.id,
    title: t.title,
    routeLabel: t.route_label,
    provider: t.provider,
    priceEur: Number(t.price_eur) || 0,
    durationMin: t.duration_min,
    pickupInfo: t.pickup_info,
    savedAt: t.booked_at_label,
    steps: Array.isArray(t.steps) ? t.steps : [],
  };
}

function mapRecentRows(rows = []) {
  const deduped = [];
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.from_stop?.id}|${row.to_stop?.id}`;
    if (!row.from_stop?.id || !row.to_stop?.id || seen.has(key)) continue;
    seen.add(key);
    deduped.push({ id: row.id, from: row.from_stop, to: row.to_stop, searchedAt: row.searched_at });
    if (deduped.length >= 6) break;
  }
  return deduped;
}

function prefsToProfileRow(userId, prefs) {
  return {
    user_id: userId,
    display_name: prefs.displayName,
    has_deutschlandticket: prefs.hasDeutschlandticket,
    accessible_mode: prefs.accessibleOnly,
    max_walk_meters: prefs.maxWalkMeters,
    excluded_modes: prefs.excludedModes,
    easy_mode: prefs.easyMode,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Alles rund um Konto & Cloud-Sync (Supabase): Anmeldestatus, Profil-Einstellungen,
 * Favoriten-Orte, gemerkte Verbindungen und Suchverlauf.
 *
 * @param {object} params
 * @param {object} params.prefs aktuelle Einstellungen (werden bei Änderung synchronisiert)
 * @param {(profile: object) => void} params.onProfileLoaded übernimmt Einstellungen aus der Cloud
 * @param {(recent: object[]) => void} params.onRecentSearchesLoaded übernimmt den Cloud-Suchverlauf
 */
export function useUserAccount({ prefs, onProfileLoaded, onRecentSearchesLoaded }) {
  const [active, setActive] = useState(() => hasStoredSupabaseSession() || urlContainsAuthCallback());
  const [authUser, setAuthUser] = useState(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [profileHydrated, setProfileHydrated] = useState(false);
  const [savedPlaces, setSavedPlaces] = useState([]);
  const [savedTrips, setSavedTrips] = useState(() => readStorage(LOCAL_TRIPS_KEY, []));
  const [lastError, setLastError] = useState('');

  // Neueste Callbacks/Prefs ohne Effekt-Neustarts verfügbar machen
  const latest = useRef({ prefs, onProfileLoaded, onRecentSearchesLoaded });
  useLayoutEffect(() => {
    latest.current = { prefs, onProfileLoaded, onRecentSearchesLoaded };
  });
  const loadedUserIdRef = useRef(null);

  /** Supabase laden (z. B. wenn Konto-Dialog oder Fahrgemeinschaften geöffnet werden). */
  const activate = useCallback(() => setActive(true), []);

  const loadUserCloudData = useCallback(async (supabase, user) => {
    const [profileRes, placesRes, tripsRes, searchesRes] = await Promise.all([
      supabase.from('user_profiles').select('*').eq('user_id', user.id).maybeSingle(),
      supabase
        .from('user_saved_places')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true }),
      supabase
        .from('user_tickets')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('user_recent_searches')
        .select('*')
        .eq('user_id', user.id)
        .order('searched_at', { ascending: false })
        .limit(12),
    ]);

    // Nutzer hat sich inzwischen abgemeldet oder gewechselt → Ergebnis verwerfen
    if (loadedUserIdRef.current !== user.id) return;

    if (profileRes.data) {
      latest.current.onProfileLoaded?.(profileRes.data);
    } else if (!profileRes.error) {
      // Erstes Login: aktuelle lokale Einstellungen als Profil übernehmen
      const current = latest.current.prefs;
      const initialName = user.user_metadata?.display_name || current.displayName || '';
      await supabase
        .from('user_profiles')
        .upsert(prefsToProfileRow(user.id, { ...current, displayName: initialName }), {
          onConflict: 'user_id',
        });
      if (initialName) latest.current.onProfileLoaded?.({ display_name: initialName });
    }

    if (Array.isArray(placesRes.data)) setSavedPlaces(placesRes.data);
    if (Array.isArray(tripsRes.data)) setSavedTrips(tripsRes.data.map(mapTripRow));
    if (Array.isArray(searchesRes.data)) {
      latest.current.onRecentSearchesLoaded?.(mapRecentRows(searchesRes.data));
    }

    const firstError = [profileRes, placesRes, tripsRes, searchesRes].find((r) => r.error)?.error;
    setLastError(firstError ? 'Einige Kontodaten konnten nicht geladen werden.' : '');
    setProfileHydrated(true);
  }, []);

  // Anmeldestatus beobachten (INITIAL_SESSION liefert auch die bestehende Sitzung)
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let subscription = null;

    loadSupabase().then((supabase) => {
      if (cancelled) return;
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        const user = session?.user || null;
        setAuthUser(user);
        if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true);

        if (!user) {
          loadedUserIdRef.current = null;
          setProfileHydrated(false);
          setSavedPlaces([]);
          setSavedTrips(readStorage(LOCAL_TRIPS_KEY, []));
          return;
        }
        // Nur bei neuem Nutzer laden, nicht bei jedem Token-Refresh.
        if (loadedUserIdRef.current === user.id) return;
        loadedUserIdRef.current = user.id;
        // Supabase empfiehlt, im Callback keine weiteren Supabase-Aufrufe direkt
        // auszuführen (Deadlock-Gefahr) – daher kurz entkoppeln.
        setTimeout(() => {
          loadUserCloudData(supabase, user).catch(() => {
            setLastError('Kontodaten konnten nicht geladen werden.');
          });
        }, 0);
      });
      subscription = data?.subscription || null;
    });

    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [active, loadUserCloudData]);

  // Einstellungen automatisch synchronisieren (entprellt)
  const { displayName, hasDeutschlandticket, accessibleOnly, maxWalkMeters, excludedModes, easyMode } =
    prefs;
  useEffect(() => {
    if (!authUser || !profileHydrated) return undefined;
    const timer = setTimeout(async () => {
      const supabase = await loadSupabase();
      const { error } = await supabase
        .from('user_profiles')
        .upsert(
          prefsToProfileRow(authUser.id, {
            displayName,
            hasDeutschlandticket,
            accessibleOnly,
            maxWalkMeters,
            excludedModes,
            easyMode,
          }),
          { onConflict: 'user_id' }
        );
      if (error) setLastError('Einstellungen konnten nicht gespeichert werden.');
    }, PROFILE_SYNC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [
    authUser,
    profileHydrated,
    displayName,
    hasDeutschlandticket,
    accessibleOnly,
    maxWalkMeters,
    excludedModes,
    easyMode,
  ]);

  // Gemerkte Verbindungen ohne Konto lokal speichern
  useEffect(() => {
    if (!authUser) writeStorage(LOCAL_TRIPS_KEY, savedTrips);
  }, [authUser, savedTrips]);

  const recordRecentSearch = useCallback(
    async (entry) => {
      if (!authUser) return;
      const supabase = await loadSupabase();
      await supabase
        .from('user_recent_searches')
        .insert({ user_id: authUser.id, from_stop: entry.from, to_stop: entry.to });
    },
    [authUser]
  );

  const saveTrip = useCallback(
    async (trip) => {
      setSavedTrips((prev) => [trip, ...prev.filter((t) => t.id !== trip.id)].slice(0, 30));
      if (!authUser) return;
      const supabase = await loadSupabase();
      // Tabelle heißt historisch noch „user_tickets“ – sie enthält gemerkte Verbindungen.
      const { data, error } = await supabase
        .from('user_tickets')
        .insert({
          user_id: authUser.id,
          booking_code: trip.id,
          title: trip.title,
          route_label: trip.routeLabel,
          provider: trip.provider || '',
          price_eur: Number(trip.priceEur) || 0,
          duration_min: trip.durationMin ?? null,
          payment: '',
          is_shared: false,
          pickup_info: trip.pickupInfo || null,
          booked_at_label: trip.savedAt || '',
          steps: trip.steps || [],
        })
        .select('id')
        .single();
      if (error) {
        setLastError('Verbindung konnte nicht im Konto gespeichert werden.');
        return;
      }
      setSavedTrips((prev) => prev.map((t) => (t.id === trip.id ? { ...t, dbId: data.id } : t)));
    },
    [authUser]
  );

  const removeTrip = useCallback(
    async (trip) => {
      const previous = savedTrips;
      setSavedTrips((prev) => prev.filter((t) => t.id !== trip.id));
      if (!authUser || !trip.dbId) return;
      const supabase = await loadSupabase();
      const { error } = await supabase.from('user_tickets').delete().eq('id', trip.dbId);
      if (error) {
        setSavedTrips(previous);
        setLastError('Verbindung konnte nicht gelöscht werden.');
      }
    },
    [authUser, savedTrips]
  );

  const addSavedPlace = useCallback(
    async ({ label, kind, stop }) => {
      if (!authUser || !stop) return;
      const supabase = await loadSupabase();
      const { data, error } = await supabase
        .from('user_saved_places')
        .insert({
          user_id: authUser.id,
          label,
          kind,
          stop_id: stop.id,
          stop_name: stop.name,
          stop_short_name: stop.shortName || stop.name,
          lat: stop.coords?.[0] ?? null,
          lng: stop.coords?.[1] ?? null,
          stop_type: stop.type || 'stop',
        })
        .select()
        .single();
      if (error || !data) {
        setLastError('Ort konnte nicht gespeichert werden.');
        return;
      }
      setSavedPlaces((prev) => [...prev, data]);
    },
    [authUser]
  );

  const deleteSavedPlace = useCallback(
    async (placeId) => {
      if (!authUser) return;
      const previous = savedPlaces;
      setSavedPlaces((prev) => prev.filter((p) => p.id !== placeId));
      const supabase = await loadSupabase();
      const { error } = await supabase.from('user_saved_places').delete().eq('id', placeId);
      if (error) {
        setSavedPlaces(previous);
        setLastError('Ort konnte nicht gelöscht werden.');
      }
    },
    [authUser, savedPlaces]
  );

  return {
    authUser,
    activate,
    recoveryMode,
    setRecoveryMode,
    savedPlaces,
    addSavedPlace,
    deleteSavedPlace,
    savedTrips,
    saveTrip,
    removeTrip,
    recordRecentSearch,
    lastError,
    clearError: () => setLastError(''),
  };
}
