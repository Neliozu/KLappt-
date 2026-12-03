import { estimateTransitFareEur } from './fareEstimator.js';
import { fetchStreetRoute } from './streetRouter.js';

const VRN_BASE = 'https://trias.vrn.de/vrn';
const stopSearchCache = new Map();
const STOP_CACHE_TTL_MS = 60_000;

async function fetchVrnJson(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`VRN HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function formatBerlinDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return {
    itdDate: `${get('year')}${get('month')}${get('day')}`,
    itdTime: `${get('hour')}${get('minute')}`,
  };
}

function calcDelayMin(plannedIso, estimatedIso) {
  if (!plannedIso || !estimatedIso) return 0;
  const p = Date.parse(plannedIso);
  const e = Date.parse(estimatedIso);
  if (Number.isNaN(p) || Number.isNaN(e)) return 0;
  return Math.round((e - p) / 60000);
}

function formatClock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function mapProductToMode(product) {
  const cls = Number(product?.class);
  const name = (product?.name || '').toLowerCase();
  if (cls === 100 || cls === 99 || name.includes('fuß') || name.includes('walk')) return 'walk';
  // EFA product classes: 5=Bus, 6=Regionalbus, 7=Schnellbus, 10=AST/Rufbus
  if (cls === 5 || cls === 6 || cls === 7 || cls === 10 || name.includes('bus')) return 'bus';
  // 4 = Straßenbahn / Tram
  if (cls === 4 || name.includes('tram') || name.includes('straßenbahn')) return 'tram';
  // 0=Zug/Fernverkehr, 1=S-Bahn, 2=U-Bahn, 3=Stadtbahn/Regionalzug, 13/14=Regional-/Nahverkehrszug
  if (
    cls === 0 ||
    cls === 1 ||
    cls === 2 ||
    cls === 3 ||
    cls === 13 ||
    cls === 14 ||
    name.includes('bahn') ||
    name.includes('zug') ||
    /\b(re|rb|ire|ice|ic|ec)\b/.test(name)
  ) {
    return 'train';
  }
  return 'bus';
}

function isLongDistanceVrnLeg(leg) {
  const cls = Number(leg?.transportation?.product?.class);
  const name = (leg?.transportation?.name || leg?.transportation?.disassembledName || '').toLowerCase();
  return cls === 0 && /\b(ice|ic|ec|tgv|rj|flx)\b/.test(name);
}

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

function estimateVrnPrice(distanceKm) {
  if (distanceKm <= 2.2) return 2.1; // Kurzstrecke
  if (distanceKm <= 10) return 2.9; // Preisstufe 2 (Stadtgebiet KL)
  if (distanceKm <= 22) return 4.6; // Regional VRN
  return 6.8;
}

const KL_CENTER_COORDS = [49.4401, 7.7716];

async function queryVrnStopfinder(term) {
  const key = term.toLowerCase();
  const cached = stopSearchCache.get(key);
  if (cached && Date.now() - cached.ts < STOP_CACHE_TTL_MS) return cached.locations;

  const params = new URLSearchParams({
    outputFormat: 'RapidJSON',
    type_sf: 'any',
    name_sf: term,
    coordOutputFormat: 'WGS84[dd.ddddd]',
    locationServerActive: '1',
  });

  const data = await fetchVrnJson(`${VRN_BASE}/XML_STOPFINDER_REQUEST?${params.toString()}`, 3500);
  const locations = data.locations || [];
  if (stopSearchCache.size > 80) stopSearchCache.clear();
  stopSearchCache.set(key, { ts: Date.now(), locations });
  return locations;
}

export async function searchVrnStops(query, refCoords = KL_CENTER_COORDS) {
  const trimmed = (query || '').trim();
  if (trimmed.length < 2) return [];

  const anchor =
    Array.isArray(refCoords) && refCoords.length === 2 && !Number.isNaN(refCoords[0])
      ? refCoords
      : KL_CENTER_COORDS;

  const isAnchorNearKl = haversineKm(KL_CENTER_COORDS, anchor) <= 20;
  const mentionsKl = /kaiserslautern|\bkl\b/i.test(trimmed);

  // Suche parallel deutschlandweit + gezielt im Pilot-Standort KL falls Anker nahe KL
  const [globalRes, klRes] = await Promise.allSettled([
    queryVrnStopfinder(trimmed),
    !mentionsKl && isAnchorNearKl
      ? queryVrnStopfinder(`Kaiserslautern ${trimmed}`)
      : Promise.resolve([]),
  ]);

  const queryTokens = trimmed
    .toLowerCase()
    .split(/[\s,.-]+/)
    .filter((t) => t.length >= 3);

  const klFiltered = (klRes.status === 'fulfilled' ? klRes.value : []).filter((loc) => {
    const haystack = `${loc.name || ''} ${loc.disassembledName || ''} ${loc.parent?.name || ''}`.toLowerCase();
    const specificTokens = queryTokens.filter((t) => !['hbf', 'bahnhof', 'hauptbahnhof'].includes(t));
    if (specificTokens.length > 0) {
      return specificTokens.every((t) => haystack.includes(t));
    }
    return (loc.matchQuality || 0) >= 600;
  });

  const rawLocations = [
    ...klFiltered,
    ...(globalRes.status === 'fulfilled' ? globalRes.value : []),
  ];

  const seen = new Set();
  const normalized = [];

  for (const loc of rawLocations) {
    if (!loc.coord || loc.coord.length !== 2) continue;
    const dedupeKey = loc.id || `${loc.name}|${loc.parent?.name || ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const coords = [Number(loc.coord[0]), Number(loc.coord[1])];
    const distFromUserKm = haversineKm(anchor, coords);
    const isLocalCore = distFromUserKm <= 10;
    const isWithin50Km = distFromUserKm <= 50;

    // Tier 0 = Nahbereich (<= 10 km), Tier 1 = Umkreis <= 50 km um Standort, Tier 2 = Rest von Deutschland
    const regionTier = isLocalCore ? 0 : isWithin50Km ? 1 : 2;

    normalized.push({
      id: loc.id,
      name: loc.name,
      shortName: loc.disassembledName || loc.name,
      locality: loc.parent?.name || '',
      type: loc.type || 'stop',
      coords,
      matchQuality: loc.matchQuality || 0,
      distKm: Number(distFromUserKm.toFixed(1)),
      isWithin50Km,
      regionTier,
    });
  }

  return normalized
    .sort((a, b) => {
      if (a.regionTier !== b.regionTier) return a.regionTier - b.regionTier;
      if (b.matchQuality !== a.matchQuality) return b.matchQuality - a.matchQuality;
      return a.distKm - b.distKm;
    })
    .slice(0, 12);
}

export async function getVrnDepartures(stopId, limit = 16) {
  if (!stopId) return [];
  const { itdDate, itdTime } = formatBerlinDateTime();

  const params = new URLSearchParams({
    commonMacro: 'dm',
    outputFormat: 'RapidJSON',
    type_dm: 'any',
    name_dm: stopId,
    itdDate,
    itdTime,
    useRealtime: '1',
    locationServerActive: '1',
    coordOutputFormat: 'WGS84[dd.ddddd]',
    mode: 'direct',
    limit: String(limit),
  });

  const data = await fetchVrnJson(`${VRN_BASE}/XML_DM_REQUEST?${params.toString()}`, 4000);

  return (data.stopEvents || []).slice(0, limit).map((ev, idx) => {
    const planned = ev.departureTimePlanned;
    const estimated = ev.departureTimeEstimated || planned;
    const delayMin = calcDelayMin(planned, estimated);
    const transport = ev.transportation || {};
    const mode = mapProductToMode(transport.product);
    const cancelled =
      (ev.realtimeStatus || []).includes('TRIP_CANCELLED') ||
      (ev.infos || []).some((i) => /ausfall|entfällt/i.test(i.title || i.subtitle || ''));

    return {
      id: `${stopId}-${idx}-${planned || idx}`,
      line: transport.disassembledName || transport.number || transport.name || 'ÖPNV',
      lineFullName: transport.name || transport.number || 'ÖPNV',
      destination: transport.destination?.name || 'Unbekanntes Ziel',
      operator: transport.operator?.name || 'VRN',
      mode,
      platform: ev.location?.properties?.platformName || ev.location?.disassembledName || '',
      plannedTime: formatClock(planned),
      estimatedTime: formatClock(estimated),
      delayMin,
      isRealtime: Boolean(ev.isRealtimeControlled),
      cancelled,
      alerts: (ev.infos || []).map((i) => i.title || i.subtitle).filter(Boolean).slice(0, 2),
    };
  });
}

function parseDateTimeToVrn(dateTimeStr) {
  // Expects "YYYY-MM-DDTHH:MM" in local Europe/Berlin wall clock
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dateTimeStr || '');
  if (!m) return formatBerlinDateTime();
  return {
    itdDate: `${m[1]}${m[2]}${m[3]}`,
    itdTime: `${m[4]}${m[5]}`,
  };
}

export async function getVrnTrips(originId, destId, options = {}) {
  const {
    accessible = false,
    count = 5,
    excludedModes = new Set(),
    timeMode = 'now',
    dateTime = '',
    maxWalkMeters = 350,
  } = options;
  const { itdDate, itdTime } =
    timeMode === 'now' || !dateTime ? formatBerlinDateTime() : parseDateTimeToVrn(dateTime);

  // VRN immer mit ausreichend Gehzeit-Puffer abfragen (min. 15 Min),
  // damit Bus/Bahn-Verbindungen zuverlässig gefunden und ggf. als Intermodal-Kette optimiert werden können.
  const vrnMaxWalkMin = Math.max(15, Math.ceil(maxWalkMeters / 60));
  const isCoordId = (v) => /:WGS84\[/.test(v || '');

  const params = new URLSearchParams({
    outputFormat: 'RapidJSON',
    type_origin: isCoordId(originId) ? 'coord' : 'any',
    name_origin: originId,
    type_destination: isCoordId(destId) ? 'coord' : 'any',
    name_destination: destId,
    itdDate,
    itdTime,
    itdTripDateTimeDepArr: timeMode === 'arr' ? 'arr' : 'dep',
    useRealtime: '1',
    locationServerActive: '1',
    coordOutputFormat: 'WGS84[dd.ddddd]',
    calcNumberOfTrips: String(Math.max(count, 6)),
    trITMOT: '100',
    trITMOTvalue100: String(vrnMaxWalkMin),
  });

  if (accessible) {
    params.set('wheelchair', 'on');
    params.set('noSolidStairs', 'on');
    params.set('noEscalators', 'on');
    params.set('changeSpeed', 'slow');
  }

  // EFA / VRN MOT exclusion flags
  if (excludedModes.has('bus')) {
    params.set('exclMOT_5', '1');
    params.set('exclMOT_6', '1');
    params.set('exclMOT_7', '1');
    params.set('exclMOT_10', '1');
  }
  if (excludedModes.has('train')) {
    params.set('exclMOT_0', '1');
    params.set('exclMOT_1', '1');
    params.set('exclMOT_2', '1');
    params.set('exclMOT_3', '1');
    params.set('exclMOT_13', '1');
    params.set('exclMOT_14', '1');
  }

  const data = await fetchVrnJson(`${VRN_BASE}/XML_TRIP_REQUEST2?${params.toString()}`, 7000);

  const journeys = await Promise.all(
    (data.journeys || []).map(async (journey, jIdx) => {
      const legs = journey.legs || [];
      const firstLeg = legs[0];
      const lastLeg = legs[legs.length - 1];

      const depPlanned = firstLeg?.origin?.departureTimePlanned;
      const depEstimated = firstLeg?.origin?.departureTimeEstimated || depPlanned;
      const arrPlanned = lastLeg?.destination?.arrivalTimePlanned;
      const arrEstimated = lastLeg?.destination?.arrivalTimeEstimated || arrPlanned;

      const totalSeconds = legs.reduce((acc, leg) => acc + (Number(leg.duration) || 0), 0);
      const clockDiffMin =
        depEstimated && arrEstimated
          ? Math.round((Date.parse(arrEstimated) - Date.parse(depEstimated)) / 60000)
          : 0;
      const durationMin = Math.max(1, clockDiffMin > 0 ? clockDiffMin : Math.round(totalSeconds / 60));

      const maxDelayMin = legs.reduce((max, leg) => {
        const d1 = calcDelayMin(leg.origin?.departureTimePlanned, leg.origin?.departureTimeEstimated);
        const d2 = calcDelayMin(leg.destination?.arrivalTimePlanned, leg.destination?.arrivalTimeEstimated);
        return Math.max(max, d1, d2);
      }, 0);

      const isRealtime = legs.some((leg) => leg.isRealtimeControlled);
      const transitLegs = legs.filter((leg) => mapProductToMode(leg.transportation?.product) !== 'walk');
      const transfers = Math.max(0, transitLegs.length - 1);

      const startCoord = firstLeg?.origin?.coord;
      const endCoord = lastLeg?.destination?.coord;
      const distanceKm = haversineKm(startCoord, endCoord);
      const hasLongDistance = transitLegs.some((leg) => isLongDistanceVrnLeg(leg));
      const priceEur = estimateTransitFareEur(distanceKm, hasLongDistance);

      const lineNames = transitLegs
        .map((l) => l.transportation?.name || l.transportation?.disassembledName)
        .filter(Boolean);

      const providers = [
        ...new Set(
          transitLegs
            .map((l) => l.transportation?.operator?.name || 'VRN')
            .filter(Boolean)
        ),
      ];

      const alerts = legs
        .flatMap((l) => (l.infos || []).map((i) => i.title || i.subtitle))
        .filter(Boolean)
        .slice(0, 3);

      const accessibilityHints = [
        ...new Set(
          transitLegs.flatMap((l) => {
            const out = [];
            const attrs = l.transportation?.properties?.attributes || [];
            if (l.properties?.PlanLowFloorVehicle === '1' || attrs.includes('PLAN_LOWFLOORVEHICLE')) {
              out.push('Niederflurfahrzeug');
            }
            if (l.properties?.PlanWheelChairAccess === '1' || attrs.includes('PLAN_WHEELCHAIRACCESS')) {
              out.push('Rollstuhlgerechter Einstieg');
            }
            for (const h of l.hints || []) {
              const txt = String(h.content || h.infoText || '').trim();
              if (/behindertengerecht|rollstuhl|niederflur|barrierefrei|rampe/i.test(txt)) {
                out.push(txt);
              }
            }
            return out;
          })
        ),
      ].slice(0, 3);

      const hasVerifiedAccess = accessibilityHints.length > 0;
      const isAccessibleJourney =
        hasVerifiedAccess ||
        accessible ||
        transitLegs.every((l) => mapProductToMode(l.transportation?.product) !== 'train');

      const path = [];
      const steps = await Promise.all(
        legs.map(async (leg) => {
          const mode = mapProductToMode(leg.transportation?.product);
          const legDelay = calcDelayMin(
            leg.origin?.departureTimePlanned,
            leg.origin?.departureTimeEstimated
          );
          const lineTitle = leg.transportation?.name || (mode === 'walk' ? 'Fußweg' : 'ÖPNV');
          const toStop = leg.destination?.disassembledName || leg.destination?.name || '';
          const fromTime = formatClock(
            leg.origin?.departureTimeEstimated || leg.origin?.departureTimePlanned
          );
          const fromCoords =
            Array.isArray(leg.origin?.coord) && leg.origin.coord.length >= 2
              ? [Number(leg.origin.coord[0]), Number(leg.origin.coord[1])]
              : null;
          const toCoords =
            Array.isArray(leg.destination?.coord) && leg.destination.coord.length >= 2
              ? [Number(leg.destination.coord[0]), Number(leg.destination.coord[1])]
              : null;

          let legPath = [];
          if (Array.isArray(leg.coords) && leg.coords.length >= 2) {
            const step = leg.coords.length > 120 ? Math.ceil(leg.coords.length / 80) : 1;
            for (let i = 0; i < leg.coords.length; i += step) {
              legPath.push([Number(leg.coords[i][0]), Number(leg.coords[i][1])]);
            }
            const lastPt = leg.coords[leg.coords.length - 1];
            legPath.push([Number(lastPt[0]), Number(lastPt[1])]);
          } else if (fromCoords && toCoords) {
            if (mode === 'walk' && haversineKm(fromCoords, toCoords) > 0.05) {
              const routed = await fetchStreetRoute('foot', fromCoords, toCoords, 1800);
              legPath = routed?.path?.length >= 2 ? routed.path : [fromCoords, toCoords];
            } else {
              legPath = [fromCoords, toCoords];
            }
          }

          return {
            mode,
            label:
              mode === 'walk'
                ? `${Math.max(1, Math.round((leg.duration || 60) / 60))} Min zu Fuß bis ${toStop}`
                : `${lineTitle} ab ${fromTime} → ${toStop}`,
            provider: leg.transportation?.operator?.name || (mode === 'walk' ? 'Fußweg' : 'VRN'),
            durationMin: Math.max(1, Math.round((leg.duration || 60) / 60)),
            delayMin: legDelay,
            priceEur: 0,
            fromCoords,
            toCoords,
            path: legPath,
          };
        })
      );

      for (const st of steps) {
        if (st.path?.length >= 2) {
          path.push(...st.path);
        }
      }

      return {
        id: `vrn-live-${jIdx}-${depPlanned || jIdx}`,
        source: 'vrn-live',
        category: jIdx === 0 ? 'fastest' : transfers === 0 ? 'comfortable' : 'cheapest',
        badge:
          maxDelayMin > 2
            ? `VRN Live · +${maxDelayMin} Min`
            : isRealtime
            ? 'VRN Echtzeit · Pünktlich'
            : 'VRN Fahrplan',
        name: lineNames.length > 0 ? lineNames.join(' + ') : 'Fußweg / Direkt',
        providers: providers.length > 0 ? providers : ['VRN'],
        durationMin,
        priceEur,
        transitPriceEur: priceEur,
        extraPriceEur: 0,
        dticketCovered: !hasLongDistance,
        transfers,
        accessible: isAccessibleJourney,
        accessibilityHints,
        co2Grams: Math.round(distanceKm * 32),
        departure: `${formatClock(depEstimated)} → ${formatClock(arrEstimated)}`,
        departureTs: depEstimated ? Date.parse(depEstimated) : Date.now(),
        departurePlanned: formatClock(depPlanned),
        departureEstimated: formatClock(depEstimated),
        arrivalEstimated: formatClock(arrEstimated),
        delayMin: maxDelayMin,
        isRealtime,
        isPublicTransit: true,
        alerts,
        color: maxDelayMin >= 5 ? '#f59e0b' : '#2563eb',
        steps,
        path: path.length >= 2 ? path : [startCoord, endCoord].filter(Boolean),
      };
    })
  );

  const filteredJourneys = journeys.filter((j) => {
    const steps = j.steps || [];
    const stepModes = new Set(steps.map((s) => s.mode));
    // Reine Fußweg-Ergebnisse von VRN ausfiltern (für kurze Strecken greift unsere eigene Walk-Only-Regel)
    const isPureWalk = steps.length > 0 && steps.every((s) => s.mode === 'walk');
    if (isPureWalk) return false;
    if (excludedModes.has('bus') && (stepModes.has('bus') || stepModes.has('tram'))) return false;
    if (excludedModes.has('train') && stepModes.has('train')) return false;
    return true;
  });

  return {
    provider: 'vrn',
    fetchedAt: new Date().toISOString(),
    journeys: filteredJourneys,
  };
}
