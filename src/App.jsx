import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowUpDown,
  Bike,
  Briefcase,
  Bus,
  Car,
  Clock,
  ExternalLink,
  Eye,
  Footprints,
  History,
  Home,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Star,
  Ticket,
  Train,
  User,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { getModeStyle } from './lib/modeStyles';
import KLMap from './components/KLMap';
import AuthModal from './components/AuthModal';
import BookingModal from './components/BookingModal';
import StopSearchInput from './components/StopSearchInput';
import DepartureBoard from './components/DepartureBoard';
import LiveSharedRides from './components/LiveSharedRides';
import LiveDisruptionFeed from './components/LiveDisruptionFeed';

function ModeIcon({ mode, className = 'h-3.5 w-3.5' }) {
  switch (mode) {
    case 'bus':
    case 'tram':
      return <Bus className={className} />;
    case 'train':
      return <Train className={className} />;
    case 'bike':
      return <Bike className={className} />;
    case 'scooter':
      return <Zap className={className} />;
    case 'car':
    case 'taxi':
      return <Car className={className} />;
    case 'shared':
      return <Users className={className} />;
    case 'wait':
      return <Clock className={className} />;
    default:
      return <Footprints className={className} />;
  }
}

const VEHICLE_OPTIONS = [
  { id: 'bus', label: 'Bus' },
  { id: 'train', label: 'Bahn' },
  { id: 'scooter', label: 'E-Scooter' },
  { id: 'bike', label: 'Leihrad' },
  { id: 'car', label: 'Carsharing' },
  { id: 'uber', label: 'Uber' },
];

function getCurrentLocalDateTimeInput() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
    now.getHours()
  )}:${pad(now.getMinutes())}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState('routes'); // 'routes' | 'disruption' | 'departures' | 'tickets'
  const [fromStop, setFromStop] = useState(null);
  const [toStop, setToStop] = useState(null);
  const [userCoords, setUserCoords] = useState(null); // Geräte-Standort für 50km-Vorschlags-Priorisierung
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [timeMode, setTimeMode] = useState('now'); // 'now' | 'dep' | 'arr'
  const [plannedDateTime, setPlannedDateTime] = useState(() => getCurrentLocalDateTimeInput());
  const [filterMode, setFilterMode] = useState('fastest'); // 'fastest' | 'cheapest'
  const [accessibleOnly, setAccessibleOnly] = useState(() => {
    try {
      return localStorage.getItem('klappt_accessible') === '1';
    } catch {
      return false;
    }
  });
  const [hasDeutschlandticket, setHasDeutschlandticket] = useState(() => {
    try {
      return localStorage.getItem('klappt_dticket') === '1';
    } catch {
      return false;
    }
  });
  const [excludedModes, setExcludedModes] = useState([]); // e.g. ['scooter', 'uber']
  const [maxWalkMeters, setMaxWalkMeters] = useState(350); // 150m – 1500m
  const [delayMinutes, setDelayMinutes] = useState(20); // Frei eingebbare Verspätung/Wartezeit in Min
  const [isCancelled, setIsCancelled] = useState(false); // Komplettausfall vs. Verspätung um X Min
  const [selectedLiveIssue, setSelectedLiveIssue] = useState(null); // Übernommene echte Live-Störung
  const [testDisruption, setTestDisruption] = useState(null); // Über "Tests"-Button erzeugte lokale Zugverspätung
  const [walkOnlyInfo, setWalkOnlyInfo] = useState(null);
  const [easyMode, setEasyMode] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [routes, setRoutes] = useState([]);
  const [disruption, setDisruption] = useState(null);
  const [liveVehicles, setLiveVehicles] = useState([]);
  const [hasLiveVehiclesLoaded, setHasLiveVehiclesLoaded] = useState(false);
  const [gbfsMeta, setGbfsMeta] = useState(null);
  const [loadingTrips, setLoadingTrips] = useState(false);
  const [tripError, setTripError] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState(null);

  const [bookingTarget, setBookingTarget] = useState(null);
  const [bookedTickets, setBookedTickets] = useState([]);
  const tripsAbortRef = useRef(null);

  // Auth & Synchronisierte Nutzerdaten (Supabase)
  const [authUser, setAuthUser] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [profileHydrated, setProfileHydrated] = useState(false);
  const [displayName, setDisplayName] = useState(() => {
    try {
      return localStorage.getItem('kl_display_name') || '';
    } catch {
      return '';
    }
  });
  const [savedPlaces, setSavedPlaces] = useState([]);
  const [recentSearches, setRecentSearches] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('klappt_recent_searches') || '[]');
    } catch {
      return [];
    }
  });
  const lastRecordedSearchRef = useRef('');

  const disruptionActive = activeTab === 'disruption';

  const fetchLiveTrips = useCallback(async () => {
    if (!fromStop?.id || !toStop?.id) {
      setRoutes([]);
      setDisruption(null);
      setWalkOnlyInfo(null);
      setSelectedRouteId(null);
      return;
    }

    if (tripsAbortRef.current) {
      tripsAbortRef.current.abort();
    }
    const controller = new AbortController();
    tripsAbortRef.current = controller;

    setLoadingTrips(true);
    setTripError('');
    try {
      const params = new URLSearchParams({
        from: fromStop.id,
        to: toStop.id,
        fromName: fromStop.shortName || fromStop.name,
        toName: toStop.shortName || toStop.name,
        accessible: accessibleOnly ? '1' : '0',
        maxWalkMeters: String(maxWalkMeters),
        timeMode,
      });
      if (timeMode !== 'now' && plannedDateTime) {
        params.set('dateTime', plannedDateTime);
      }
      if (excludedModes.length > 0) {
        params.set('exclude', excludedModes.join(','));
      }
      if (fromStop.coords) {
        params.set('fromLat', String(fromStop.coords[0]));
        params.set('fromLng', String(fromStop.coords[1]));
      }
      if (toStop.coords) {
        params.set('toLat', String(toStop.coords[0]));
        params.set('toLng', String(toStop.coords[1]));
      }

      const res = await fetch(`/api/trips?${params.toString()}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      if (Array.isArray(data.routes)) {
        setRoutes(data.routes);
        setWalkOnlyInfo(
          data.walkOnly
            ? { distanceMeters: data.walkDistanceMeters, maxWalkMeters: data.maxWalkMeters }
            : null
        );
        setDisruption(data.disruption || null);
        if (data.gbfsMeta) setGbfsMeta(data.gbfsMeta);
        setSelectedRouteId(null);
      } else {
        throw new Error('Empty routes');
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setRoutes([]);
      setDisruption(null);
      setWalkOnlyInfo(null);
      setTripError('Live-Verbindungen konnten gerade nicht geladen werden. Bitte erneut versuchen.');
    } finally {
      if (tripsAbortRef.current === controller) {
        setLoadingTrips(false);
      }
    }
  }, [fromStop, toStop, accessibleOnly, excludedModes, maxWalkMeters, timeMode, plannedDateTime]);

  const toggleVehicleMode = (modeId) => {
    setExcludedModes((prev) =>
      prev.includes(modeId) ? prev.filter((m) => m !== modeId) : [...prev, modeId]
    );
  };

  useEffect(() => {
    try {
      localStorage.setItem('klappt_accessible', accessibleOnly ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [accessibleOnly]);

  useEffect(() => {
    try {
      localStorage.setItem('klappt_dticket', hasDeutschlandticket ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [hasDeutschlandticket]);

  useEffect(() => {
    document.documentElement.classList.toggle('easy-mode', easyMode);
    return () => document.documentElement.classList.remove('easy-mode');
  }, [easyMode]);

  // Supabase Auth Session & Cloud-Daten laden
  const loadUserCloudData = useCallback(async (user) => {
    if (!user) {
      setProfileHydrated(false);
      setSavedPlaces([]);
      return;
    }

    const [profileRes, placesRes, ticketsRes, searchesRes] = await Promise.all([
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

    if (profileRes.data) {
      const p = profileRes.data;
      if (typeof p.has_deutschlandticket === 'boolean') {
        setHasDeutschlandticket(p.has_deutschlandticket);
      }
      if (typeof p.max_walk_meters === 'number') {
        setMaxWalkMeters(Math.min(1500, Math.max(150, p.max_walk_meters)));
      }
      if (Array.isArray(p.excluded_modes)) {
        setExcludedModes(p.excluded_modes);
      }
      if (typeof p.easy_mode === 'boolean') {
        setEasyMode(p.easy_mode);
      }
      if (typeof p.accessible_mode === 'boolean') {
        setAccessibleOnly(p.accessible_mode);
      }
      if (typeof p.display_name === 'string') {
        setDisplayName(p.display_name);
        try {
          localStorage.setItem('kl_display_name', p.display_name);
        } catch {}
      }
    } else {
      const initialName = user.user_metadata?.display_name || '';
      if (initialName) {
        setDisplayName(initialName);
        try {
          localStorage.setItem('kl_display_name', initialName);
        } catch {}
      }
      await supabase.from('user_profiles').upsert(
        {
          user_id: user.id,
          display_name: initialName,
          has_deutschlandticket: localStorage.getItem('klappt_dticket') === '1',
          accessible_mode: localStorage.getItem('klappt_accessible') === '1',
          max_walk_meters: 350,
          excluded_modes: [],
          easy_mode: false,
        },
        { onConflict: 'user_id' }
      );
    }

    if (Array.isArray(placesRes.data)) {
      setSavedPlaces(placesRes.data);
    }

    if (Array.isArray(ticketsRes.data)) {
      setBookedTickets(
        ticketsRes.data.map((t) => ({
          id: t.booking_code,
          dbId: t.id,
          title: t.title,
          routeLabel: t.route_label,
          provider: t.provider,
          priceEur: Number(t.price_eur) || 0,
          durationMin: t.duration_min,
          payment: t.payment,
          isShared: Boolean(t.is_shared),
          pickupInfo: t.pickup_info,
          bookedAt: t.booked_at_label,
          steps: Array.isArray(t.steps) ? t.steps : [],
        }))
      );
    }

    if (Array.isArray(searchesRes.data)) {
      const deduped = [];
      const seen = new Set();
      for (const row of searchesRes.data) {
        const key = `${row.from_stop?.id}|${row.to_stop?.id}`;
        if (!row.from_stop?.id || !row.to_stop?.id || seen.has(key)) continue;
        seen.add(key);
        deduped.push({
          id: row.id,
          from: row.from_stop,
          to: row.to_stop,
          searchedAt: row.searched_at,
        });
        if (deduped.length >= 6) break;
      }
      setRecentSearches(deduped);
    }

    setProfileHydrated(true);
  }, []);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const user = data?.session?.user || null;
      setAuthUser(user);
      if (user) loadUserCloudData(user);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user || null;
      setAuthUser(user);
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
        setAuthModalOpen(true);
      }
      if (user) {
        loadUserCloudData(user);
      } else {
        setProfileHydrated(false);
        setSavedPlaces([]);
        setBookedTickets([]);
      }
    });

    return () => {
      mounted = false;
      listener?.subscription?.unsubscribe();
    };
  }, [loadUserCloudData]);

  // Einstellungen automatisch in Supabase synchronisieren (debounced)
  useEffect(() => {
    if (!authUser || !profileHydrated) return;
    const timer = setTimeout(() => {
      supabase
        .from('user_profiles')
        .upsert(
          {
            user_id: authUser.id,
            display_name: displayName,
            has_deutschlandticket: hasDeutschlandticket,
            accessible_mode: accessibleOnly,
            max_walk_meters: maxWalkMeters,
            excluded_modes: excludedModes,
            easy_mode: easyMode,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        )
        .then(() => {});
    }, 350);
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

  // Letzte gesuchte Strecken speichern (lokal + Cloud bei Login)
  useEffect(() => {
    if (!fromStop?.id || !toStop?.id) return;
    const key = `${fromStop.id}|${toStop.id}`;
    if (lastRecordedSearchRef.current === key) return;
    lastRecordedSearchRef.current = key;

    const entry = {
      id: `recent-${Date.now()}`,
      from: {
        id: fromStop.id,
        name: fromStop.name,
        shortName: fromStop.shortName || fromStop.name,
        coords: fromStop.coords || null,
        type: fromStop.type || 'stop',
      },
      to: {
        id: toStop.id,
        name: toStop.name,
        shortName: toStop.shortName || toStop.name,
        coords: toStop.coords || null,
        type: toStop.type || 'stop',
      },
      searchedAt: new Date().toISOString(),
    };

    setRecentSearches((prev) => {
      const filtered = prev.filter((item) => `${item.from?.id}|${item.to?.id}` !== key);
      const next = [entry, ...filtered].slice(0, 6);
      try {
        localStorage.setItem('klappt_recent_searches', JSON.stringify(next));
      } catch {}
      return next;
    });

    if (authUser) {
      supabase
        .from('user_recent_searches')
        .insert({
          user_id: authUser.id,
          from_stop: entry.from,
          to_stop: entry.to,
        })
        .then(() => {});
    }
  }, [fromStop, toStop, authUser]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLiveTrips();
    }, 180);
    return () => clearTimeout(timer);
  }, [fetchLiveTrips]);

  // Prüft still, ob Standortberechtigung bereits erteilt wurde, um Vorschläge im 50-km-Umkreis zu priorisieren
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.permissions
      ?.query?.({ name: 'geolocation' })
      .then((perm) => {
        if (perm.state === 'granted') {
          navigator.geolocation.getCurrentPosition(
            (pos) => setUserCoords([pos.coords.latitude, pos.coords.longitude]),
            () => {},
            { maximumAge: 120000, timeout: 5000 }
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const coords = fromStop?.coords || userCoords || [49.4401, 7.7716];
    fetch(`/api/gbfs/vehicles?lat=${coords[0]}&lng=${coords[1]}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.vehicles) {
          setLiveVehicles(data.vehicles);
          setHasLiveVehiclesLoaded(true);
        }
        if (data?.meta) setGbfsMeta(data.meta);
      })
      .catch(() => {});
  }, [fromStop?.id, fromStop?.coords, userCoords]);

  const currentScenario = useMemo(
    () => ({
      from: fromStop,
      to: toStop,
      routes,
      disruption,
    }),
    [fromStop, toStop, routes, disruption]
  );

  const visibleRoutes = useMemo(() => {
    let list = routes.map((r) => {
      if (!hasDeutschlandticket || !r.isPublicTransit || r.dticketCovered === false) {
        return r;
      }
      if (r.source === 'intermodal-chain') {
        const extra =
          typeof r.extraPriceEur === 'number'
            ? r.extraPriceEur
            : Math.max(0, Number((r.priceEur - (r.transitPriceEur || 0)).toFixed(2)));
        return {
          ...r,
          originalPriceEur: r.priceEur,
          priceEur: Number(extra.toFixed(2)),
          dticketApplied: true,
          dticketLabel: 'ÖPNV inkl. D-Ticket',
        };
      }
      return {
        ...r,
        originalPriceEur: r.priceEur,
        priceEur: 0,
        dticketApplied: true,
        dticketLabel: 'Deutschlandticket',
      };
    });

    if (accessibleOnly) {
      list = list.filter((r) => r.accessible);
    }

    if (filterMode === 'cheapest') {
      list.sort((a, b) => {
        if (a.priceEur !== b.priceEur) return a.priceEur - b.priceEur;
        return a.durationMin - b.durationMin;
      });
    } else {
      // Standard: Schnellste zuerst, bei Gleichstand weniger Umstiege / günstiger zuerst
      list.sort((a, b) => {
        if (a.durationMin !== b.durationMin) return a.durationMin - b.durationMin;
        if (accessibleOnly && a.transfers !== b.transfers) return a.transfers - b.transfers;
        return a.priceEur - b.priceEur;
      });
    }
    return list;
  }, [routes, filterMode, accessibleOnly, hasDeutschlandticket]);

  const adjustedDisruption = useMemo(() => {
    if (!disruption) return null;
    const baseTransitMin = Math.max(5, (disruption.waitDurationMin || 30) - 22);
    const effectiveDelay = isCancelled ? Math.max(30, delayMinutes || 30) : Math.max(1, delayMinutes || 1);
    const waitDurationMin = baseTransitMin + effectiveDelay;
    const lineName =
      selectedLiveIssue
        ? `${selectedLiveIssue.line} → ${selectedLiveIssue.destination}`
        : routes.find((r) => r.isPublicTransit)?.name || 'ÖPNV-Verbindung';
    return {
      ...disruption,
      headline: isCancelled
        ? `${lineName} fällt aus`
        : `${lineName} hat +${effectiveDelay} Min Verspätung`,
      reason: isCancelled
        ? `Komplettausfall gemeldet · Sofort-Alternativen für ${fromStop?.shortName || 'Start'} → ${toStop?.shortName || 'Ziel'}.`
        : `Verspätung/Wartezeit +${effectiveDelay} Min · Vergleich Warten vs. schnellere Alternativen.`,
      waitDurationMin,
      alternatives: (disruption.alternatives || []).map((alt) => ({
        ...alt,
        timeSavedMin: Math.max(1, waitDurationMin - alt.durationMin),
      })),
    };
  }, [disruption, delayMinutes, isCancelled, selectedLiveIssue, routes, fromStop, toStop]);

  const visibleAlternatives = useMemo(() => {
    const alts = adjustedDisruption?.alternatives || [];
    if (accessibleOnly) {
      return alts.filter((a) => a.accessible);
    }
    return alts;
  }, [adjustedDisruption, accessibleOnly]);

  const activeMapRoute = useMemo(() => {
    if (disruptionActive) {
      return (
        visibleAlternatives.find((a) => a.id === selectedRouteId) ||
        visibleAlternatives[0] ||
        null
      );
    }
    return visibleRoutes.find((r) => r.id === selectedRouteId) || visibleRoutes[0] || null;
  }, [visibleRoutes, visibleAlternatives, disruptionActive, selectedRouteId]);

  const handleSwapStops = () => {
    setFromStop(toStop);
    setToStop(fromStop);
  };

  const handleToggleTestDisruption = () => {
    if (testDisruption) {
      setTestDisruption(null);
      if (selectedLiveIssue?.isTest) setSelectedLiveIssue(null);
      return;
    }

    const plannedDate = new Date(Date.now() + 8 * 60000);
    const estDate = new Date(plannedDate.getTime() + 28 * 60000);
    const fmt = (d) =>
      d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

    const simulated = {
      id: `test-s1-kl-${Date.now()}`,
      isTest: true,
      source: 'test-simulation',
      line: 'S1',
      destination: 'Landstuhl, Bahnhof',
      operator: 'DB Regio Mitte',
      mode: 'train',
      platform: '5',
      plannedPlatform: '2',
      platformChanged: true,
      plannedTime: fmt(plannedDate),
      estimatedTime: fmt(estDate),
      delayMin: 28,
      isRealtime: true,
      cancelled: false,
      alerts: ['Signalstörung bei Kaiserslautern-Einsiedlerhof'],
    };

    setTestDisruption(simulated);
    setActiveTab('disruption');
  };

  const handleSelectLiveDisruption = async (item) => {
    setSelectedLiveIssue(item);
    if (item.cancelled) {
      setIsCancelled(true);
    } else {
      setIsCancelled(false);
      setDelayMinutes(Math.max(5, item.delayMin || 15));
    }

    // Falls noch kein Start eingetragen ist, automatisch KL Hbf als Start setzen
    if (!fromStop) {
      setFromStop({
        id: 'de:07312:9035',
        name: 'Kaiserslautern, Hbf',
        shortName: 'KL Hbf',
        coords: [49.436263, 7.768253],
        type: 'stop',
      });
    }

    // Endpunkt der betroffenen Linie automatisch auflösen, damit sofort Alternativen erscheinen
    const cleanDest = (item.destination || '')
      .replace(/^Ankunft KL Hbf \(aus Richtung /i, '')
      .replace(/\)$/, '')
      .trim();

    if (cleanDest) {
      try {
        const res = await fetch(`/api/stops?q=${encodeURIComponent(cleanDest)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.stops?.[0]) {
            setToStop(data.stops[0]);
            return;
          }
        }
      } catch {
        // Ignore and let user enter custom destination
      }
    }
  };

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Standortabfrage wird von diesem Browser nicht unterstützt.');
      return;
    }
    setLocating(true);
    setGeoError('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setUserCoords([lat, lng]);
        const coordId = `${lng.toFixed(5)}:${lat.toFixed(5)}:WGS84[dd.ddddd]`;

        let resolvedName = `Standort (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        let resolvedShort = 'Mein Standort';

        try {
          const res = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
          if (res.ok) {
            const data = await res.json();
            if (data.name) resolvedName = data.name;
            if (data.shortName) resolvedShort = data.shortName;
          }
        } catch {
          // Keep coordinate fallback
        }

        setFromStop({
          id: coordId,
          name: resolvedName,
          shortName: resolvedShort,
          coords: [lat, lng],
          type: 'coord',
        });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err.code === 1
            ? 'Standortzugriff wurde im Browser abgelehnt.'
            : 'Standort konnte gerade nicht ermittelt werden (erfordert HTTPS oder localhost).'
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  };

  const handleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    if (!fromStop || !toStop) {
      const utterance = new SpeechSynthesisUtterance(
        'Bitte gib zuerst Start und Ziel ein, damit ich dir deine Verbindung vorlesen kann.'
      );
      utterance.lang = 'de-DE';
      utterance.onend = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
      return;
    }

    let text = '';
    if (disruptionActive && adjustedDisruption) {
      const best = visibleAlternatives[0] || adjustedDisruption.alternatives?.[0];
      text = `Störung auf der Strecke von ${fromStop.name} nach ${toStop.name}. ${adjustedDisruption.headline}. Beste Alternative: ${best?.name}, Fahrzeit ${best?.durationMin} Minuten, ${best?.timeSavedMin} Minuten schneller als zu warten. Preis ${best?.priceEur.toFixed(2).replace('.', ',')} Euro.`;
    } else {
      const best = activeMapRoute || routes[0];
      if (!best) return;
      text = `Verbindung von ${fromStop.name} nach ${toStop.name}: ${best.name}. Dauer ${best.durationMin} Minuten, Preis ${best.priceEur.toFixed(2).replace('.', ',')} Euro.`;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'de-DE';
    utterance.rate = easyMode ? 0.92 : 1.02;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  const handleConfirmBooking = (ticket) => {
    setBookedTickets((prev) => [ticket, ...prev]);
    if (authUser) {
      supabase
        .from('user_tickets')
        .insert({
          user_id: authUser.id,
          booking_code: ticket.id,
          title: ticket.title,
          route_label: ticket.routeLabel,
          provider: ticket.provider || '',
          price_eur: Number(ticket.priceEur) || 0,
          duration_min: ticket.durationMin ?? null,
          payment: ticket.payment || '',
          is_shared: Boolean(ticket.isShared),
          pickup_info: ticket.pickupInfo || null,
          booked_at_label: ticket.bookedAt || '',
          steps: ticket.steps || [],
        })
        .then(() => {});
    }
  };

  const handleUpdateDisplayName = async (newName) => {
    setDisplayName(newName);
    try {
      localStorage.setItem('kl_display_name', newName);
    } catch {}
    if (authUser) {
      await supabase
        .from('user_profiles')
        .upsert(
          {
            user_id: authUser.id,
            display_name: newName,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        );
    }
  };

  const handleAddSavedPlace = async ({ label, kind, stop }) => {
    if (!authUser || !stop) return;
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
    if (!error && data) {
      setSavedPlaces((prev) => [...prev, data]);
    }
  };

  const handleDeleteSavedPlace = async (placeId) => {
    if (!authUser) return;
    setSavedPlaces((prev) => prev.filter((p) => p.id !== placeId));
    await supabase.from('user_saved_places').delete().eq('id', placeId);
  };

  const handleSelectSavedPlace = (place) => {
    const stopObj = {
      id: place.stop_id,
      name: place.stop_name,
      shortName: place.stop_short_name || place.label,
      coords:
        typeof place.lat === 'number' && typeof place.lng === 'number'
          ? [place.lat, place.lng]
          : null,
      type: place.stop_type || 'stop',
    };
    if (!fromStop) {
      setFromStop(stopObj);
    } else if (toStop?.id === stopObj.id) {
      setFromStop(stopObj);
    } else {
      setToStop(stopObj);
    }
  };

  return (
    <div
      className={`flex h-screen flex-col overflow-hidden bg-[#f4f7fa] text-[#042449] ${
        easyMode ? 'easy-mode' : ''
      }`}
    >
      {/* KLappt Brand Header */}
      <header className="z-[500] shrink-0 border-b border-[#d7e2ee] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <div className="flex items-center gap-3">
            <img
              src="/klappt-icon.svg"
              alt="KLappt Logo"
              className="h-12 w-12 shrink-0 object-contain"
            />
            <span className="h-8 w-px bg-[#d7e2ee]" aria-hidden="true" />
            <img
              src="/klappt-header.svg"
              alt="KLappt – Ko-Mobilität Kaiserslautern"
              className="h-12 w-auto object-contain sm:h-14"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSpeak}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                isSpeaking
                  ? 'border-[#042449] bg-[#042449] text-white'
                  : 'border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#f4f7fa]'
              }`}
            >
              {isSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{isSpeaking ? 'Stopp' : 'Vorlesen'}</span>
            </button>

            <button
              type="button"
              onClick={() => setEasyMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                easyMode
                  ? 'border-[#042449] bg-[#042449] text-white'
                  : 'border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#f4f7fa]'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Große Schrift</span>
            </button>

            <button
              type="button"
              onClick={handleToggleTestDisruption}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                testDisruption
                  ? 'border-[#d81920] bg-[#d81920] text-white hover:bg-[#b8141a]'
                  : 'border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#f4f7fa]'
              }`}
              title="Test-Zugverspätung bei Kaiserslautern erzeugen oder beenden"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{testDisruption ? 'Test beenden' : 'Tests'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
                authUser
                  ? 'border-[#042449] bg-[#042449] text-white hover:bg-[#0a366b]'
                  : 'border-[#042449] bg-white text-[#042449] hover:bg-[#eef3f8]'
              }`}
              title={authUser ? 'Mein Konto & gespeicherte Orte' : 'Anmelden oder Registrieren'}
            >
              {authUser ? (
                <>
                  <UserCheck className="h-3.5 w-3.5" />
                  <span className="max-w-[110px] truncate">
                    {displayName || authUser.email?.split('@')[0] || 'Konto'}
                  </span>
                </>
              ) : (
                <>
                  <User className="h-3.5 w-3.5" />
                  <span>Anmelden</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Full-bleed Split Layout */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left Transit Sidebar */}
        <aside
          className={`flex w-full shrink-0 flex-col border-b border-[#d7e2ee] bg-white transition-[width] duration-200 lg:border-r lg:border-b-0 ${
            easyMode ? 'lg:w-[540px] xl:w-[590px]' : 'lg:w-[440px] xl:w-[470px]'
          }`}
        >
          {/* Underline Tabs */}
          <nav className="grid shrink-0 grid-cols-4 border-b border-[#d7e2ee] px-1">
            {[
              { id: 'routes', label: 'Verbindungen' },
              { id: 'disruption', label: 'Ausgefallen?' },
              { id: 'departures', label: 'Abfahrten' },
              { id: 'tickets', label: `Tickets (${bookedTickets.length})` },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`border-b-2 py-3 text-xs font-semibold transition ${
                    active
                      ? 'border-[#d81920] text-[#042449]'
                      : tab.id === 'disruption'
                      ? 'border-transparent text-[#d81920] hover:text-[#b8141a]'
                      : 'border-transparent text-[#6989ab] hover:text-[#042449]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Scrollable Panel Body */}
          <div className="custom-scroll flex-1 overflow-y-auto">
            {(activeTab === 'routes' || activeTab === 'disruption') && (
              <div>
                {/* Start / Destination Form */}
                <div className="border-b border-[#d7e2ee] bg-[#f4f7fa] p-4">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 space-y-2">
                      <StopSearchInput
                        label="Start"
                        value={fromStop}
                        onSelect={(s) => {
                          setGeoError('');
                          setFromStop(s);
                        }}
                        onUseCurrentLocation={handleUseCurrentLocation}
                        locating={locating}
                        biasCoords={userCoords}
                        dotClass="bg-[#042449]"
                      />
                      {geoError && (
                        <p className="text-[11px] text-[#d81920]">{geoError}</p>
                      )}
                      <StopSearchInput
                        label="Ziel"
                        value={toStop}
                        onSelect={setToStop}
                        biasCoords={fromStop?.coords || userCoords}
                        dotClass="bg-[#d81920]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleSwapStops}
                      className="icon-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#d7e2ee] bg-white text-[#6989ab] transition hover:border-[#042449] hover:text-[#042449]"
                      title="Start und Ziel tauschen"
                    >
                      <ArrowUpDown className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Gespeicherte Favoriten-Orte (1-Klick-Auswahl) */}
                  {authUser && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {savedPlaces.map((place) => {
                        const Icon =
                          place.kind === 'home' ? Home : place.kind === 'work' ? Briefcase : Star;
                        return (
                          <button
                            key={place.id}
                            type="button"
                            onClick={() => handleSelectSavedPlace(place)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1 text-[11px] font-medium text-[#042449] transition hover:border-[#042449] hover:bg-[#eef3f8]"
                            title={`${place.label}: ${place.stop_name} (Klick setzt ${
                              !fromStop ? 'Start' : 'Ziel'
                            })`}
                          >
                            <Icon className="h-3 w-3 text-[#6989ab]" />
                            <span className="max-w-[110px] truncate">{place.label}</span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setAuthModalOpen(true)}
                        className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#6989ab]/60 bg-white/60 px-2 py-1 text-[11px] font-medium text-[#6989ab] transition hover:border-[#042449] hover:text-[#042449]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{savedPlaces.length === 0 ? 'Favorit speichern (Zuhause / Uni)' : 'Ort'}</span>
                      </button>
                    </div>
                  )}

                  {/* Departure / Arrival Time Selector */}
                  {activeTab === 'routes' && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {[
                        { id: 'now', label: 'Jetzt' },
                        { id: 'dep', label: 'Abfahrt' },
                        { id: 'arr', label: 'Ankunft' },
                      ].map((tm) => (
                        <button
                          key={tm.id}
                          type="button"
                          onClick={() => {
                            if (tm.id !== 'now' && timeMode === 'now') {
                              setPlannedDateTime(getCurrentLocalDateTimeInput());
                            }
                            setTimeMode(tm.id);
                          }}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                            timeMode === tm.id
                              ? 'bg-[#042449] text-white'
                              : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
                          }`}
                        >
                          {tm.label}
                        </button>
                      ))}

                      {timeMode !== 'now' && (
                        <input
                          type="datetime-local"
                          value={plannedDateTime}
                          onChange={(e) => setPlannedDateTime(e.target.value)}
                          className="tabular min-w-0 flex-1 rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1.5 text-xs font-medium text-[#042449] outline-none focus:border-[#042449]"
                          aria-label={
                            timeMode === 'arr' ? 'Gewünschte Ankunftszeit' : 'Gewünschte Abfahrtszeit'
                          }
                        />
                      )}
                    </div>
                  )}

                  {activeTab === 'disruption' ? (
                    /* Custom Delay Input + Ausgefallen Toggle */
                    <div className="mt-3 border-t border-[#d7e2ee] pt-2.5">
                      <label
                        htmlFor="delay-minutes-input"
                        className="block text-xs font-medium text-[#042449]/80"
                      >
                        Aktuelle Verspätung / Wartezeit
                      </label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div
                          className={`flex flex-1 items-center rounded-md border bg-white px-2.5 py-1.5 transition ${
                            !isCancelled
                              ? 'border-[#042449]'
                              : 'border-[#d7e2ee] opacity-60'
                          }`}
                        >
                          <span className="mr-1 text-xs font-medium text-[#6989ab]">+</span>
                          <input
                            id="delay-minutes-input"
                            type="number"
                            min={1}
                            max={180}
                            value={delayMinutes}
                            onFocus={() => setIsCancelled(false)}
                            onChange={(e) => {
                              setIsCancelled(false);
                              const val = e.target.value;
                              setDelayMinutes(val === '' ? '' : Math.max(1, Math.min(180, Number(val))));
                            }}
                            placeholder="20"
                            className="tabular w-full bg-transparent text-sm font-semibold text-[#042449] outline-none"
                          />
                          <span className="ml-1.5 text-xs font-medium text-[#6989ab]">Min</span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setIsCancelled((v) => !v)}
                          className={`shrink-0 rounded-md border px-3.5 py-2 text-xs font-semibold transition ${
                            isCancelled
                              ? 'border-[#d81920] bg-[#d81920] text-white'
                              : 'border-[#d7e2ee] bg-white text-[#d81920] hover:border-[#d81920] hover:bg-red-50'
                          }`}
                        >
                          Ausgefallen
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Clean Filter Row */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { id: 'fastest', label: 'Schnellste' },
                            { id: 'cheapest', label: 'Günstigste' },
                          ].map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setFilterMode(f.id)}
                              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                                filterMode === f.id
                                  ? 'bg-[#042449] text-white'
                                  : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setAccessibleOnly((v) => !v)}
                            aria-pressed={accessibleOnly}
                            className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                              accessibleOnly
                                ? 'bg-sky-700 text-white shadow-sm'
                                : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
                            }`}
                            title="Barrierearme Routen bevorzugen (stufenarme Wege, Niederflur-Hinweise, ohne E-Scooter/Leihrad)"
                          >
                            <Accessibility className="h-3.5 w-3.5" />
                            <span>Barrierearm</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={fetchLiveTrips}
                          disabled={loadingTrips || !fromStop || !toStop}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#6989ab] hover:text-[#042449] disabled:opacity-40"
                          title="Verbindungen aktualisieren"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${loadingTrips ? 'animate-spin' : ''}`} />
                        </button>
                      </div>

                      {/* Deutschlandticket Toggle */}
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[#d7e2ee] bg-white px-3 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <Ticket
                            className={`h-4 w-4 shrink-0 ${
                              hasDeutschlandticket ? 'text-emerald-600' : 'text-[#6989ab]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#042449]">
                              Deutschlandticket
                            </div>
                            <div className="truncate text-[11px] text-[#6989ab]">
                              {hasDeutschlandticket
                                ? 'Aktiv · Nahverkehr (Bus & Regionalbahn) 0,00 €'
                                : 'Nahverkehr kostenlos in Preis & Sortierung einrechnen'}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={hasDeutschlandticket}
                          onClick={() => setHasDeutschlandticket((v) => !v)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
                            hasDeutschlandticket ? 'bg-emerald-600' : 'bg-[#cbd8e6]'
                          }`}
                          title="Deutschlandticket umschalten"
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                              hasDeutschlandticket ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>

                      {/* Walkability Threshold Control (150m – 1.5km) */}
                      <div className="mt-3 border-t border-[#d7e2ee] pt-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-medium text-[#042449]/80">
                            <Footprints className="h-3.5 w-3.5 text-[#6989ab]" />
                            Laufbar bis
                          </span>
                          <span className="tabular font-semibold text-[#042449]">
                            {maxWalkMeters >= 1000
                              ? `${(maxWalkMeters / 1000).toFixed(2).replace('.', ',')} km`
                              : `${maxWalkMeters} m`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={150}
                          max={1500}
                          step={50}
                          value={maxWalkMeters}
                          onChange={(e) => setMaxWalkMeters(Number(e.target.value))}
                          className="mt-1.5 h-1.5 w-full cursor-pointer accent-[#042449]"
                          aria-label="Maximale laufbare Distanz"
                        />
                        <div className="tabular mt-0.5 flex justify-between text-[10px] text-[#6989ab]">
                          <span>150 m</span>
                          <span>800 m</span>
                          <span>1,5 km</span>
                        </div>
                      </div>

                      {/* Vehicle Mode Exclusions */}
                      <div className="mt-3 border-t border-[#d7e2ee] pt-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#042449]/80">
                            Verkehrsmittel (abwählen zum Ausschließen)
                          </span>
                          {excludedModes.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExcludedModes([])}
                              className="text-[11px] font-medium text-[#d81920] hover:underline"
                            >
                              Zurücksetzen
                            </button>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {VEHICLE_OPTIONS.map((v) => {
                            const excluded = excludedModes.includes(v.id);
                            return (
                              <button
                                key={v.id}
                                type="button"
                                onClick={() => toggleVehicleMode(v.id)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                                  excluded
                                    ? 'border-[#d7e2ee] bg-white text-[#6989ab]/70 line-through'
                                    : 'border-[#042449] bg-[#042449] text-white hover:bg-[#0a366b]'
                                }`}
                                title={
                                  excluded
                                    ? `${v.label} wieder aktivieren`
                                    : `${v.label} ausschließen`
                                }
                              >
                                <ModeIcon mode={v.id === 'uber' ? 'car' : v.id} className="h-3 w-3" />
                                <span>{v.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Echter Live-Störungsmonitor + Live-Fahrgemeinschaften im Ausgefallen?-Tab */}
                {activeTab === 'disruption' && (
                  <>
                    <LiveDisruptionFeed
                      onSelectDisruption={handleSelectLiveDisruption}
                      injectedTestDisruption={testDisruption}
                    />
                    <LiveSharedRides
                      fromStop={fromStop}
                      toStop={toStop}
                      defaultDisplayName={displayName}
                      authUser={authUser}
                      estimatedTotalPrice={
                        routes.find((r) => r.bookingType === 'deeplink')?.priceEur ||
                        adjustedDisruption?.alternatives?.find((a) => a.type === 'uber')?.priceEur ||
                        10.5
                      }
                      lineNote={
                        selectedLiveIssue
                          ? `${selectedLiveIssue.line} → ${selectedLiveIssue.destination} (${
                              selectedLiveIssue.cancelled
                                ? 'Ausfall'
                                : `+${selectedLiveIssue.delayMin} Min`
                            })`
                          : adjustedDisruption?.headline || ''
                      }
                    />
                  </>
                )}

                {/* Empty State when Start or Ziel not yet chosen */}
                {!fromStop || !toStop ? (
                  <div className="px-6 py-8 text-center">
                    <p className="text-sm font-medium text-neutral-800">
                      {activeTab === 'disruption'
                        ? 'Weitere Sofort-Alternativen berechnen'
                        : 'Wohin möchtest du in Kaiserslautern?'}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                      {activeTab === 'disruption'
                        ? 'Gib oben Start und Ziel ein – dann vergleichen wir das Warten auf den nächsten Zug oder Bus deiner aktuellen Linie direkt mit E-Scooter, VRNnextbike, stadtmobil, Uber und Ruftaxi. Außerdem kannst du oben eine neue Fahrgemeinschaft starten.'
                        : 'Gib oben eine Haltestelle, einen Bahnhof oder deine Privatadresse ein.'}
                    </p>

                    {recentSearches.length > 0 && (
                      <div className="mt-5 text-left">
                        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6989ab]">
                          <History className="h-3.5 w-3.5" />
                          <span>Letzte Strecken</span>
                        </div>
                        <div className="divide-y divide-neutral-100 overflow-hidden rounded-lg border border-[#d7e2ee] bg-white">
                          {recentSearches.slice(0, 5).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setFromStop(item.from);
                                setToStop(item.to);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-[#f4f7fa]"
                            >
                              <span className="truncate font-medium text-[#042449]">
                                {item.from?.shortName || item.from?.name} →{' '}
                                {item.to?.shortName || item.to?.name}
                              </span>
                              <span className="shrink-0 text-[11px] text-[#6989ab]">Öffnen</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : activeTab === 'disruption' ? (
                  /* AUSGEFALLEN? TAB CONTENT */
                  <div>
                    {loadingTrips ? (
                      <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-500">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Suche Sofort-Alternativen…</span>
                      </div>
                    ) : walkOnlyInfo ? (
                      <div className="p-4 text-xs text-emerald-900">
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5">
                          Deine Strecke ({walkOnlyInfo.distanceMeters} m) liegt innerhalb deiner
                          Laufbar-Grenze – am schnellsten bist du direkt zu Fuß am Ziel.
                        </div>
                      </div>
                    ) : adjustedDisruption ? (
                      <>
                        <div className="border-b border-red-200 bg-red-50 px-4 py-3.5">
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-red-950">
                                {adjustedDisruption.headline}
                              </div>
                              <p className="mt-0.5 text-xs text-red-900/80">
                                {adjustedDisruption.reason}
                              </p>
                              <div className="tabular mt-2 flex items-center justify-between rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs">
                                <span className="flex items-center gap-1.5 text-neutral-600">
                                  <Clock className="h-3.5 w-3.5 text-red-700" />
                                  Auf nächsten ÖPNV warten
                                </span>
                                <span className="font-semibold text-red-700">
                                  {adjustedDisruption.waitDurationMin} Min · 0,00 €
                                </span>
                              </div>

                              {/* Alternativer Endpunkt / eigener Ausstieg */}
                              <div className="mt-2.5 rounded-md border border-red-200/80 bg-white/90 p-2.5">
                                <p className="mb-1.5 text-[11px] font-medium text-[#042449]">
                                  Wo wolltest du aussteigen? (Alternativer Endpunkt / Zieladresse)
                                </p>
                                <StopSearchInput
                                  label="Ausstieg"
                                  value={toStop}
                                  onSelect={setToStop}
                                  biasCoords={fromStop?.coords || userCoords}
                                  placeholder="Ausstiegshaltestelle oder Zieladresse eingeben…"
                                  dotClass="bg-[#d81920]"
                                />
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="divide-y divide-neutral-200">
                          {visibleAlternatives.map((alt) => {
                            const isSelected = activeMapRoute?.id === alt.id;
                            return (
                              <div
                                key={alt.id}
                                onClick={() => setSelectedRouteId(alt.id)}
                                className={`cursor-pointer px-4 py-3.5 transition ${
                                  isSelected
                                    ? 'border-l-[3px] border-l-neutral-900 bg-neutral-50/90'
                                    : 'border-l-[3px] border-l-transparent hover:bg-neutral-50/50'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className="inline-block h-2 w-2 rounded-full"
                                        style={{ backgroundColor: alt.color }}
                                      />
                                      <span className="text-sm font-semibold text-neutral-900">
                                        {alt.name}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 text-xs text-neutral-600">
                                      {alt.pickupInfo}
                                    </p>
                                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                                      <span className="font-semibold text-emerald-700">
                                        {alt.timeSavedMin} Min schneller
                                      </span>
                                      {alt.type === 'shared-ride' && (
                                        <span className="text-neutral-600">
                                          · {alt.seatsTaken}/{alt.seatsTotal} Plätze belegt
                                        </span>
                                      )}
                                      {alt.accessible && (
                                        <span className="inline-flex items-center gap-0.5 text-neutral-600">
                                          · <Accessibility className="h-3 w-3" /> Barrierearm
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="tabular shrink-0 text-right">
                                    <div className="text-sm font-semibold text-neutral-900">
                                      {alt.durationMin} Min
                                    </div>
                                    <div className="text-sm font-semibold text-neutral-900">
                                      {alt.priceDisclaimer ? 'ca. ' : ''}
                                      {alt.priceEur === 0
                                        ? '0,00 €'
                                        : `${alt.priceEur.toFixed(2).replace('.', ',')} €`}
                                    </div>
                                    {alt.normalPriceEur && (
                                      <div className="text-[11px] text-neutral-400 line-through">
                                        ca. {alt.normalPriceEur.toFixed(2).replace('.', ',')} €
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {alt.priceDisclaimer && (
                                  <p className="mt-1 text-[11px] text-neutral-500">
                                    {alt.priceDisclaimer}
                                  </p>
                                )}

                                <div className="mt-2.5 flex items-center justify-between gap-2">
                                  <span className="text-[11px] text-neutral-500">
                                    {alt.provider}
                                  </span>
                                  {alt.bookingType === 'deeplink' && alt.deeplinkUrl ? (
                                    <a
                                      href={alt.deeplinkUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-1 rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-neutral-800"
                                    >
                                      <span>{alt.deeplinkLabel || 'In Uber öffnen'}</span>
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedRouteId(alt.id);
                                        setBookingTarget(alt);
                                      }}
                                      className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-neutral-800"
                                    >
                                      Buchen
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : (
                  /* NORMAL ROUTE LIST */
                  <div>
                    {accessibleOnly && (
                      <div className="flex items-center gap-2 border-b border-sky-200 bg-sky-50/80 px-4 py-2 text-xs text-sky-900">
                        <Accessibility className="h-3.5 w-3.5 shrink-0 text-sky-700" />
                        <span>
                          <strong>Barrierearm aktiv:</strong> Stufenarme Wege, ohne Treppen/Rolltreppen
                          sowie ohne E-Scooter &amp; Leihrad.
                        </span>
                      </div>
                    )}
                    {walkOnlyInfo && (
                      <div className="border-b border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-900">
                        Strecke ({walkOnlyInfo.distanceMeters} m) liegt innerhalb deiner
                        Laufbar-Grenze von{' '}
                        <strong>
                          {walkOnlyInfo.maxWalkMeters >= 1000
                            ? `${(walkOnlyInfo.maxWalkMeters / 1000).toFixed(2).replace('.', ',')} km`
                            : `${walkOnlyInfo.maxWalkMeters} m`}
                        </strong>{' '}
                        – es wird nur der Fußweg angezeigt.
                      </div>
                    )}
                    {loadingTrips && (
                      <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-500">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Suche Verbindungen…</span>
                      </div>
                    )}

                    {!loadingTrips && tripError && (
                      <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
                        <p>{tripError}</p>
                        <button
                          type="button"
                          onClick={fetchLiveTrips}
                          className="mt-2 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0a366b]"
                        >
                          Erneut versuchen
                        </button>
                      </div>
                    )}

                    {!loadingTrips && !tripError && visibleRoutes.length === 0 && (
                      <div className="px-6 py-10 text-center text-xs text-neutral-500">
                        Keine passenden Verbindungen mit den aktuellen Filtern gefunden.
                      </div>
                    )}

                    {!loadingTrips && !tripError && visibleRoutes.length > 0 && (
                      <div className="divide-y divide-neutral-200">
                        {visibleRoutes.map((route) => {
                          const isSelected = activeMapRoute?.id === route.id;
                          return (
                            <div
                              key={route.id}
                              onClick={() => setSelectedRouteId(route.id)}
                              className={`cursor-pointer px-4 py-3.5 transition ${
                                isSelected
                                  ? 'border-l-[3px] border-l-[#d81920] bg-[#f4f7fa]'
                                  : 'border-l-[3px] border-l-transparent hover:bg-[#f4f7fa]/60'
                              }`}
                            >
                              {/* Top Timetable Row */}
                              <div className="flex items-baseline justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                                    style={{ backgroundColor: route.color }}
                                  />
                                  <h3 className="truncate text-sm font-semibold text-neutral-900">
                                    {route.name}
                                  </h3>
                                </div>
                                <div className="tabular flex shrink-0 items-baseline gap-2.5">
                                  <span className="text-sm font-semibold text-neutral-900">
                                    {route.durationMin} Min
                                  </span>
                                  <span className="flex items-baseline gap-1.5 text-sm font-semibold text-neutral-900">
                                    {route.dticketApplied && route.originalPriceEur > route.priceEur && (
                                      <span className="text-[11px] font-normal text-neutral-400 line-through">
                                        {route.originalPriceEur.toFixed(2).replace('.', ',')} €
                                      </span>
                                    )}
                                    <span className={route.dticketApplied ? 'text-emerald-700' : ''}>
                                      {route.priceDisclaimer ? 'ca. ' : ''}
                                      {route.priceEur.toFixed(2).replace('.', ',')} €
                                    </span>
                                  </span>
                                </div>
                              </div>

                              {/* Meta Line */}
                              <div className="tabular mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500">
                                <span>{route.departure}</span>
                                <span>·</span>
                                <span>
                                  {route.transfers === 0
                                    ? 'Direkt'
                                    : `${route.transfers} Umstieg${route.transfers > 1 ? 'e' : ''}`}
                                </span>
                                {route.delayMin > 0 && (
                                  <span className="font-semibold text-amber-700">
                                    · +{route.delayMin} Min
                                  </span>
                                )}
                                {route.accessible && (
                                  <span className="inline-flex items-center gap-0.5">
                                    · <Accessibility className="h-3 w-3" /> Barrierearm
                                  </span>
                                )}
                              </div>

                              {route.priceDisclaimer && (
                                <p className="mt-1 text-[11px] text-neutral-500">
                                  {route.priceDisclaimer}
                                </p>
                              )}

                              {route.alerts && route.alerts.length > 0 && (
                                <div className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span>{route.alerts[0]}</span>
                                </div>
                              )}

                              {accessibleOnly &&
                                route.accessibilityHints &&
                                route.accessibilityHints.length > 0 && (
                                  <div className="mt-2 flex items-start gap-1.5 rounded-md border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[11px] text-sky-900">
                                    <Accessibility className="mt-0.5 h-3 w-3 shrink-0 text-sky-700" />
                                    <span>{route.accessibilityHints.join(' · ')}</span>
                                  </div>
                                )}

                              {/* Kompakter Fahrzeugketten-Überblick bei mehreren Abschnitten */}
                              {route.steps.length > 1 && (
                                <div className="mt-2.5 flex flex-wrap items-center gap-1">
                                  {route.steps.map((st, idx) => {
                                    const ms = getModeStyle(st.mode, st.provider);
                                    return (
                                      <span key={idx} className="inline-flex items-center gap-1">
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${ms.bgClass}`}
                                        >
                                          <ModeIcon mode={st.mode} className="h-3 w-3 shrink-0" />
                                          <span>{ms.label}</span>
                                          <span className="tabular opacity-75">{st.durationMin}m</span>
                                        </span>
                                        {idx < route.steps.length - 1 && (
                                          <span className="text-[10px] text-neutral-400">→</span>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Step Timeline mit farbigen Abschnitts-Indikatoren passend zur Karte */}
                              <div className="mt-2.5 space-y-1.5 border-l-2 border-neutral-200 pl-3">
                                {route.steps.map((st, idx) => {
                                  const ms = getModeStyle(st.mode, st.provider);
                                  return (
                                    <div
                                      key={idx}
                                      className="flex items-center justify-between gap-2 text-xs text-neutral-700"
                                    >
                                      <span className="flex min-w-0 items-center gap-1.5">
                                        <span
                                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                                          style={{ backgroundColor: ms.color }}
                                          title={ms.label}
                                        >
                                          <ModeIcon mode={st.mode} className="h-3 w-3" />
                                        </span>
                                        <span className="truncate">{st.label}</span>
                                      </span>
                                      <span className="tabular shrink-0 text-[11px] text-neutral-500">
                                        {st.delayMin > 0 && (
                                          <span className="mr-1 font-medium text-amber-700">
                                            +{st.delayMin}m
                                          </span>
                                        )}
                                        {st.durationMin} Min
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Action Footer */}
                              <div className="mt-3 flex items-center justify-between gap-2">
                                <span className="truncate text-[11px] text-neutral-400">
                                  {route.source === 'intermodal-chain' && (
                                    <span className="mr-1.5 rounded bg-teal-50 px-1.5 py-0.5 font-medium text-teal-800">
                                      Mobilitätskette
                                    </span>
                                  )}
                                  {route.dticketApplied && (
                                    <span className="mr-1.5 rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                                      {route.dticketLabel || 'D-Ticket'}
                                    </span>
                                  )}
                                  {route.providers.join(' · ')}
                                </span>
                                {route.isWalkOnly ? (
                                  <span className="text-xs font-medium text-emerald-700">
                                    Direkt zu Fuß
                                  </span>
                                ) : route.bookingType === 'deeplink' && route.deeplinkUrl ? (
                                  <a
                                    href={route.deeplinkUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0a366b]"
                                  >
                                    <span>{route.deeplinkLabel || 'In Uber buchen'}</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedRouteId(route.id);
                                      setBookingTarget(route);
                                    }}
                                    className="shrink-0 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0a366b]"
                                  >
                                    Buchen
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'departures' && (
              <DepartureBoard stop={fromStop} biasCoords={userCoords} />
            )}

            {activeTab === 'tickets' && (
              <div className="p-4">
                {bookedTickets.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-neutral-300 py-10 text-center">
                    <Ticket className="mx-auto h-7 w-7 text-neutral-300" />
                    <p className="mt-2 text-sm font-medium text-neutral-700">
                      Noch keine Buchung aktiv
                    </p>
                    <p className="mt-1 text-xs text-neutral-500">
                      Gebuchte Fahrscheine und Entsperrcodes erscheinen hier.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {bookedTickets.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-lg border border-neutral-200 bg-white p-3.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="tabular text-[11px] font-medium text-emerald-700">
                              Aktiv · gebucht {t.bookedAt} Uhr
                            </p>
                            <h3 className="mt-0.5 text-sm font-semibold text-neutral-900">
                              {t.title}
                            </h3>
                            <p className="text-xs text-neutral-600">{t.routeLabel}</p>
                            {t.pickupInfo && (
                              <p className="mt-1 text-xs text-neutral-500">{t.pickupInfo}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-col items-center rounded border border-neutral-200 bg-neutral-50 p-1.5">
                            <QrCode className="h-11 w-11 text-neutral-900" />
                            <span className="tabular mt-0.5 font-mono text-[10px] font-semibold text-neutral-700">
                              {t.id}
                            </span>
                          </div>
                        </div>
                        <div className="tabular mt-2.5 flex items-center justify-between border-t border-neutral-100 pt-2 text-xs text-neutral-500">
                          <span>{t.payment}</span>
                          <span className="font-semibold text-neutral-900">
                            {t.priceEur === 0
                              ? '0,00 €'
                              : `${t.priceEur.toFixed(2).replace('.', ',')} €`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Right Full-Bleed Map */}
        <main className="h-[340px] w-full flex-1 lg:h-auto">
          <KLMap
            scenario={currentScenario}
            activeRoute={activeMapRoute}
            liveVehicles={liveVehicles.filter(
              (v) =>
                !excludedModes.includes(v.type) &&
                (!accessibleOnly || (v.type !== 'bike' && v.type !== 'scooter'))
            )}
            hasLiveVehiclesLoaded={hasLiveVehiclesLoaded}
            gbfsMeta={gbfsMeta}
            disruptionActive={disruptionActive}
            easyMode={easyMode}
          />
        </main>
      </div>

      <BookingModal
        item={bookingTarget}
        scenario={currentScenario}
        onClose={() => setBookingTarget(null)}
        onConfirmBooking={handleConfirmBooking}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setPasswordRecoveryMode(false);
        }}
        user={authUser}
        recoveryMode={passwordRecoveryMode}
        onClearRecovery={() => setPasswordRecoveryMode(false)}
        displayName={displayName}
        onUpdateDisplayName={handleUpdateDisplayName}
        savedPlaces={savedPlaces}
        onAddSavedPlace={handleAddSavedPlace}
        onDeleteSavedPlace={handleDeleteSavedPlace}
        onSelectSavedPlace={handleSelectSavedPlace}
        biasCoords={fromStop?.coords || userCoords}
      />
    </div>
  );
}
