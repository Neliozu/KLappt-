import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowUpDown,
  Briefcase,
  Clock,
  Footprints,
  History,
  Home,
  Loader2,
  Plus,
  RefreshCw,
  Star,
  Ticket,
} from 'lucide-react';
import KLMap from './components/KLMap';
import AppHeader from './components/AppHeader';
import ModeIcon from './components/ModeIcon';
import RouteCard from './components/RouteCard';
import AlternativeCard from './components/AlternativeCard';
import TripDetailsModal from './components/TripDetailsModal';
import SavedTripsTab from './components/SavedTripsTab';
import StopSearchInput from './components/StopSearchInput';
import DepartureBoard from './components/DepartureBoard';
import LiveDisruptionFeed from './components/LiveDisruptionFeed';
import { usePersistentFlag, usePersistentJson, usePersistentString } from './hooks/usePersistentState';
import { useUserAccount } from './hooks/useUserAccount';
import { KL_CENTER, KL_HBF_STOP, VEHICLE_OPTIONS } from './lib/constants';
import { formatClockNow, formatDistance, formatEuro, getCurrentLocalDateTimeInput } from './lib/format';

// Supabase-abhängige Teile erst laden, wenn sie gebraucht werden
const AuthModal = lazy(() => import('./components/AuthModal'));
const LiveSharedRides = lazy(() => import('./components/LiveSharedRides'));

// Test-Störung nur lokal oder mit ?demo=1 anbieten – nicht für normale Nutzer
const DEMO_MODE =
  import.meta.env.DEV ||
  (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo'));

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
  const [accessibleOnly, setAccessibleOnly] = usePersistentFlag('klappt_accessible', false);
  const [hasDeutschlandticket, setHasDeutschlandticket] = usePersistentFlag('klappt_dticket', false);
  const [excludedModes, setExcludedModes] = usePersistentJson('klappt_excluded_modes', []);
  const [maxWalkMeters, setMaxWalkMeters] = usePersistentJson('klappt_max_walk_m', 350); // 150 m – 1,5 km
  const [easyMode, setEasyMode] = usePersistentFlag('klappt_easy_mode', false);
  const [displayName, setDisplayName] = usePersistentString('kl_display_name', '');
  const [recentSearches, setRecentSearches] = usePersistentJson('klappt_recent_searches', []);

  const [delayMinutes, setDelayMinutes] = useState(20); // Frei eingebbare Verspätung/Wartezeit in Min
  const [isCancelled, setIsCancelled] = useState(false); // Komplettausfall vs. Verspätung um X Min
  const [selectedLiveIssue, setSelectedLiveIssue] = useState(null); // Übernommene echte Live-Störung
  const [testDisruption, setTestDisruption] = useState(null); // Über "Tests"-Button erzeugte Zugverspätung
  const [walkOnlyInfo, setWalkOnlyInfo] = useState(null);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [routes, setRoutes] = useState([]);
  const [disruption, setDisruption] = useState(null);
  const [liveVehicles, setLiveVehicles] = useState([]);
  const [hasLiveVehiclesLoaded, setHasLiveVehiclesLoaded] = useState(false);
  const [loadingTrips, setLoadingTrips] = useState(false);
  const [tripError, setTripError] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState(null);

  const [detailsTarget, setDetailsTarget] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const tripsAbortRef = useRef(null);
  const lastRecordedSearchRef = useRef('');

  // Konto & Cloud-Sync (Supabase) – siehe hooks/useUserAccount.js
  const applyCloudProfile = useCallback(
    (p) => {
      if (typeof p.has_deutschlandticket === 'boolean') setHasDeutschlandticket(p.has_deutschlandticket);
      if (typeof p.max_walk_meters === 'number') {
        setMaxWalkMeters(Math.min(1500, Math.max(150, p.max_walk_meters)));
      }
      if (Array.isArray(p.excluded_modes)) setExcludedModes(p.excluded_modes);
      if (typeof p.easy_mode === 'boolean') setEasyMode(p.easy_mode);
      if (typeof p.accessible_mode === 'boolean') setAccessibleOnly(p.accessible_mode);
      if (typeof p.display_name === 'string' && p.display_name) setDisplayName(p.display_name);
    },
    [
      setHasDeutschlandticket,
      setMaxWalkMeters,
      setExcludedModes,
      setEasyMode,
      setAccessibleOnly,
      setDisplayName,
    ]
  );

  const account = useUserAccount({
    prefs: { displayName, hasDeutschlandticket, accessibleOnly, maxWalkMeters, excludedModes, easyMode },
    onProfileLoaded: applyCloudProfile,
    onRecentSearchesLoaded: setRecentSearches,
  });
  const { authUser, savedPlaces, savedTrips, recordRecentSearch } = account;

  const openAuthModal = useCallback(() => {
    account.activate();
    setAuthModalOpen(true);
  }, [account]);

  // Passwort-Reset-Link geöffnet → Konto-Dialog automatisch zeigen
  useEffect(() => {
    if (account.recoveryMode) setAuthModalOpen(true);
  }, [account.recoveryMode]);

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
    document.documentElement.classList.toggle('easy-mode', easyMode);
    return () => document.documentElement.classList.remove('easy-mode');
  }, [easyMode]);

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
      return [entry, ...filtered].slice(0, 6);
    });

    recordRecentSearch(entry).catch(() => {});
  }, [fromStop, toStop, recordRecentSearch, setRecentSearches]);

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
    const coords = fromStop?.coords || userCoords || KL_CENTER;
    fetch(`/api/gbfs/vehicles?lat=${coords[0]}&lng=${coords[1]}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.vehicles) {
          setLiveVehicles(data.vehicles);
          setHasLiveVehiclesLoaded(true);
        }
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
      // Ohne übernommene Live-Störung ist das ein selbst eingegebenes Szenario –
      // das soll auch so klingen und nicht wie eine echte Meldung.
      headline: selectedLiveIssue
        ? isCancelled
          ? `${lineName} fällt aus`
          : `${lineName} hat +${effectiveDelay} Min Verspätung`
        : isCancelled
        ? `Angenommen: ${lineName} fällt aus`
        : `Angenommen: ${lineName} hat +${effectiveDelay} Min Verspätung`,
      reason: isCancelled
        ? `${selectedLiveIssue ? 'Komplettausfall gemeldet' : 'Angenommener Ausfall'} · Sofort-Alternativen für ${fromStop?.shortName || 'Start'} → ${toStop?.shortName || 'Ziel'}.`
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
      setFromStop(KL_HBF_STOP);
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

    let text;
    if (disruptionActive && adjustedDisruption) {
      const best = visibleAlternatives[0] || adjustedDisruption.alternatives?.[0];
      text = `Störung auf der Strecke von ${fromStop.name} nach ${toStop.name}. ${adjustedDisruption.headline}.`;
      if (best) {
        text += ` Beste Alternative: ${best.name}, Fahrzeit ${best.durationMin} Minuten, ${best.timeSavedMin} Minuten schneller als zu warten. Preis ungefähr ${formatEuro(best.priceEur).replace(' €', '')} Euro.`;
      }
    } else {
      const best = activeMapRoute || routes[0];
      if (!best) return;
      text = `Verbindung von ${fromStop.name} nach ${toStop.name}: ${best.name}. Dauer ${best.durationMin} Minuten, Preis ungefähr ${formatEuro(best.priceEur).replace(' €', '')} Euro.`;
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

  const closeDetails = useCallback(() => setDetailsTarget(null), []);

  const handleSaveTrip = (item) => {
    const from = currentScenario.from;
    const to = currentScenario.to;
    const shortId = `merk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    account.saveTrip({
      id: shortId,
      sourceId: item.id,
      title: item.name,
      routeLabel: `${from?.shortName || from?.name || 'Start'} → ${to?.shortName || to?.name || 'Ziel'}`,
      provider: item.provider || item.providers?.join(' + ') || '',
      priceEur: item.priceEur,
      durationMin: item.durationMin,
      pickupInfo: item.pickupInfo || item.departure || null,
      savedAt: formatClockNow(),
      steps: (item.steps || []).map(({ mode, label, provider, durationMin, priceEur }) => ({
        mode,
        label,
        provider,
        durationMin,
        priceEur,
      })),
    });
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
      <AppHeader
        isSpeaking={isSpeaking}
        onSpeak={handleSpeak}
        easyMode={easyMode}
        onToggleEasyMode={() => setEasyMode((v) => !v)}
        showTestButton={DEMO_MODE}
        testActive={Boolean(testDisruption)}
        onToggleTest={handleToggleTestDisruption}
        authUser={authUser}
        displayName={displayName}
        onOpenAccount={openAuthModal}
      />

      {account.lastError && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900"
        >
          <span>{account.lastError}</span>
          <button type="button" onClick={account.clearError} className="font-medium underline">
            OK
          </button>
        </div>
      )}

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
              { id: 'tickets', label: `Gemerkt (${savedTrips.length})` },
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
                            {formatDistance(maxWalkMeters)}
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
                    <Suspense
                      fallback={
                        <div className="px-4 py-3 text-xs text-neutral-500">Lade Fahrgemeinschaften…</div>
                      }
                    >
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
                      onActivate={account.activate}
                    />
                    </Suspense>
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
                          {visibleAlternatives.map((alt) => (
                            <AlternativeCard
                              key={alt.id}
                              alt={alt}
                              isSelected={activeMapRoute?.id === alt.id}
                              onSelect={() => setSelectedRouteId(alt.id)}
                              onOpenDetails={() => {
                                setSelectedRouteId(alt.id);
                                setDetailsTarget(alt);
                              }}
                            />
                          ))}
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
                          {formatDistance(walkOnlyInfo.maxWalkMeters)}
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
                        {visibleRoutes.map((route) => (
                          <RouteCard
                            key={route.id}
                            route={route}
                            isSelected={activeMapRoute?.id === route.id}
                            accessibleOnly={accessibleOnly}
                            onSelect={() => setSelectedRouteId(route.id)}
                            onOpenDetails={() => {
                              setSelectedRouteId(route.id);
                              setDetailsTarget(route);
                            }}
                          />
                        ))}
                        <p className="px-4 py-3 text-[11px] text-neutral-500">
                          Alle Preise sind Schätzungen. Verbindlich ist der Preis beim jeweiligen
                          Anbieter.
                        </p>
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
              <SavedTripsTab
                trips={savedTrips}
                onRemove={account.removeTrip}
                isLoggedIn={Boolean(authUser)}
              />
            )}
          </div>

          {/* Dezenter Prototyp- & Urheberhinweis */}
          <footer className="shrink-0 border-t border-[#d7e2ee] bg-[#f4f7fa]/90 px-4 py-2 text-[11px] leading-snug text-[#6989ab]">
            <p>
              <span className="font-semibold text-[#042449]">Work in Progress</span> – Dies ist
              lediglich ein Prototyp – Erstellt von Colin Buck, Jasmin Schmitt und Jule Bauer.
            </p>
            <p className="mt-0.5 text-[10px] text-[#6989ab]/90">
              Eigentümer der Seite, des Backends und des Codes ist Colin Buck.
            </p>
          </footer>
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
            disruptionActive={disruptionActive}
            easyMode={easyMode}
          />
        </main>
      </div>

      <TripDetailsModal
        item={detailsTarget}
        scenario={currentScenario}
        hasDeutschlandticket={hasDeutschlandticket}
        isSaved={Boolean(detailsTarget && savedTrips.some((t) => t.sourceId === detailsTarget.id))}
        onSave={handleSaveTrip}
        onClose={closeDetails}
      />

      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            open={authModalOpen}
            onClose={() => {
              setAuthModalOpen(false);
              account.setRecoveryMode(false);
            }}
            user={authUser}
            recoveryMode={account.recoveryMode}
            onClearRecovery={() => account.setRecoveryMode(false)}
            displayName={displayName}
            onUpdateDisplayName={setDisplayName}
            savedPlaces={savedPlaces}
            onAddSavedPlace={account.addSavedPlace}
            onDeleteSavedPlace={account.deleteSavedPlace}
            onSelectSavedPlace={handleSelectSavedPlace}
            biasCoords={fromStop?.coords || userCoords}
          />
        </Suspense>
      )}
    </div>
  );
}
