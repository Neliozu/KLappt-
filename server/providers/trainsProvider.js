import { estimateTransitFareEur } from './fareEstimator.js';

const TRANSITOUS_BASE = 'https://api.transitous.org/api/v1';
const HEADERS = {
  'User-Agent': 'Ko-Mobilitaet-KL-Hackathon/1.0 (https://github.com/ko-mobilitaet-kl)',
  Accept: 'application/json',
};

const RAIL_MODES = new Set([
  'REGIONAL_RAIL',
  'REGIONAL_FAST_RAIL',
  'SUBURBAN',
  'RAIL',
  'LONG_DISTANCE',
]);

function decodePolyline(encoded, precision = 7) {
  if (!encoded) return [];
  const factor = 10 ** precision;
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coords = [];

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lat / factor, lng / factor]);
  }
  return coords;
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

function calcDelayMin(plannedIso, estimatedIso) {
  if (!plannedIso || !estimatedIso) return 0;
  const p = Date.parse(plannedIso);
  const e = Date.parse(estimatedIso);
  if (Number.isNaN(p) || Number.isNaN(e)) return 0;
  return Math.round((e - p) / 60000);
}

function haversineKm(c1, c2) {
  if (!c1 || !c2 || c1.length < 2 || c2.length < 2) return 10;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateRailPrice(distKm) {
  if (distKm <= 10) return 2.9;
  if (distKm <= 25) return 5.2;
  if (distKm <= 50) return 9.8;
  return 16.5;
}

async function fetchTransitous(path, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${TRANSITOUS_BASE}${path}`, {
      headers: HEADERS,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Transitous HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function toDelfiStopId(stopId) {
  if (!stopId) return null;
  if (stopId.startsWith('de-DELFI_')) return stopId;
  if (stopId.startsWith('de:')) return `de-DELFI_${stopId}`;
  return null;
}

const KL_HBF_DELFI = 'de-DELFI_de:07312:9035';

async function fetchRailDeparturesForDelfiId(delfiId, limit) {
  const data = await fetchTransitous(
    `/stoptimes?stopId=${encodeURIComponent(delfiId)}&n=40`
  );

  return (data.stopTimes || [])
    .filter((st) => RAIL_MODES.has(st.mode))
    .slice(0, limit)
    .map((st, idx) => {
      const planned = st.place?.scheduledDeparture || st.place?.departure;
      const estimated = st.place?.departure || planned;
      const delayMin = calcDelayMin(planned, estimated);
      const track = st.place?.track || '';
      const plannedTrack = st.place?.scheduledTrack || '';
      const platformChanged = Boolean(track && plannedTrack && track !== plannedTrack);

      const alerts = [];
      if (platformChanged) {
        alerts.push(`Gleiswechsel: heute Gleis ${track} statt Gleis ${plannedTrack}`);
      }
      if (st.cancelled) {
        alerts.push('Zug fällt laut Echtzeitmeldung aus');
      }

      return {
        id: `rail-${delfiId}-${idx}-${planned || idx}`,
        source: 'transitous-rail',
        line: st.routeShortName || st.displayName || 'Zug',
        lineFullName: `${st.routeShortName || 'Zug'} (${st.agencyName || 'DB Regio'})`,
        destination: st.headsign || 'Unbekanntes Ziel',
        operator: st.agencyName || 'DB Regio',
        mode: 'train',
        platform: track,
        plannedPlatform: plannedTrack,
        platformChanged,
        plannedTime: formatClock(planned),
        estimatedTime: formatClock(estimated),
        delayMin,
        isRealtime: Boolean(st.realTime),
        cancelled: Boolean(st.cancelled),
        alerts,
      };
    });
}

export async function getRegionalTrainDepartures(stopId, limit = 16) {
  const requestedDelfiId = toDelfiStopId(stopId);

  if (requestedDelfiId) {
    try {
      const deps = await fetchRailDeparturesForDelfiId(requestedDelfiId, limit);
      if (deps.length > 0) {
        return {
          stationName: null,
          isFallbackStation: false,
          departures: deps,
        };
      }
    } catch {
      // Stop is likely a bus stop or unknown to Transitous -> fall back to KL Hbf
    }
  }

  // Fallback to Kaiserslautern Hbf so regional train board is always populated
  const fallbackDeps = await fetchRailDeparturesForDelfiId(KL_HBF_DELFI, limit);
  return {
    stationName: 'Kaiserslautern Hbf',
    isFallbackStation: requestedDelfiId !== KL_HBF_DELFI,
    departures: fallbackDeps,
  };
}

/**
 * Prüft alle abfahrenden UND ankommenden Züge am KL Hbf auf Ausfälle oder Verspätungen >= 20 Min.
 */
export async function getRegionalTrainDisruptionsKL() {
  const [depRes, arrRes] = await Promise.allSettled([
    fetchTransitous(`/stoptimes?stopId=${encodeURIComponent(KL_HBF_DELFI)}&n=45&arriveBy=false`),
    fetchTransitous(`/stoptimes?stopId=${encodeURIComponent(KL_HBF_DELFI)}&n=45&arriveBy=true`),
  ]);

  const mapStopTime = (st, directionLabel, idx) => {
    const isArr = directionLabel === 'Ankunft';
    const planned = isArr
      ? st.place?.scheduledArrival || st.place?.arrival
      : st.place?.scheduledDeparture || st.place?.departure;
    const estimated = isArr
      ? st.place?.arrival || planned
      : st.place?.departure || planned;
    const delayMin = calcDelayMin(planned, estimated);

    return {
      id: `kl-rail-${isArr ? 'arr' : 'dep'}-${idx}-${planned || idx}`,
      source: 'transitous-rail',
      line: st.routeShortName || st.displayName || 'Zug',
      destination: isArr
        ? `Ankunft KL Hbf (${
            st.headsign && !/kaiserslautern/i.test(st.headsign)
              ? `weiter → ${st.headsign}`
              : 'Endhalt KL Hbf'
          })`
        : st.headsign || 'Unbekanntes Ziel',
      directionType: directionLabel,
      operator: st.agencyName || 'DB Regio',
      mode: 'train',
      platform: st.place?.track || '',
      plannedPlatform: st.place?.scheduledTrack || '',
      platformChanged: Boolean(
        st.place?.track &&
          st.place?.scheduledTrack &&
          st.place.track !== st.place.scheduledTrack
      ),
      plannedTime: formatClock(planned),
      estimatedTime: formatClock(estimated),
      delayMin,
      isRealtime: Boolean(st.realTime),
      cancelled: Boolean(st.cancelled),
      alerts: [],
    };
  };

  const depItems =
    depRes.status === 'fulfilled'
      ? (depRes.value.stopTimes || [])
          .filter((st) => RAIL_MODES.has(st.mode))
          .map((st, idx) => mapStopTime(st, 'Abfahrt', idx))
      : [];

  const arrItems =
    arrRes.status === 'fulfilled'
      ? (arrRes.value.stopTimes || [])
          .filter((st) => RAIL_MODES.has(st.mode))
          .map((st, idx) => mapStopTime(st, 'Ankunft', idx))
      : [];

  const all = [...depItems, ...arrItems];
  const filtered = all.filter((item) => item.cancelled || item.delayMin >= 20);
  return { checkedCount: all.length, items: filtered };
}

function toIsoForTransitous(dateTimeStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dateTimeStr || '');
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);

  // Exakten Europe/Berlin-Offset (CET +01:00 / CEST +02:00) via Intl ermitteln
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(utcGuess);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  const berlinAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), 0);
  const offsetMs = berlinAsUtc - utcGuess.getTime();
  const exactUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0) - offsetMs);
  return Number.isNaN(exactUtc.getTime()) ? null : exactUtc.toISOString();
}

function mapTransitousLegMode(mode) {
  if (mode === 'WALK') return 'walk';
  if (mode === 'BUS' || mode === 'COACH' || mode === 'TROLLEYBUS') return 'bus';
  if (mode === 'TRAM' || mode === 'SUBWAY') return 'tram';
  if (RAIL_MODES.has(mode)) return 'train';
  return 'bus';
}

function estimateTransitPrice(distKm, hasRail) {
  if (!hasRail) {
    if (distKm <= 2.2) return 2.1;
    if (distKm <= 10) return 2.9;
    if (distKm <= 22) return 4.6;
    return 6.8;
  }
  return estimateRailPrice(distKm);
}

export async function getRegionalTrainTrips(from, to, maxTrips = 4, options = {}) {
  const {
    timeMode = 'now',
    dateTime = '',
    excludedModes = new Set(),
    accessible = false,
  } = options;
  const fromCoords = from?.coords;
  const toCoords = to?.coords;
  if (!fromCoords || !toCoords) return [];

  const allowBus = !excludedModes.has('bus');
  const allowTrain = !excludedModes.has('train');
  if (!allowBus && !allowTrain) return [];

  const distKm = haversineKm(fromCoords, toCoords);
  // Only skip if ultra-short AND bus is excluded
  if (!allowBus && distKm < 1.2) return [];

  const requestedModes = [];
  if (allowBus) requestedModes.push('BUS', 'TRAM', 'SUBWAY');
  if (allowTrain) requestedModes.push('REGIONAL_RAIL', 'REGIONAL_FAST_RAIL', 'SUBURBAN', 'RAIL');

  const params = new URLSearchParams({
    fromPlace: `${fromCoords[0]},${fromCoords[1]}`,
    toPlace: `${toCoords[0]},${toCoords[1]}`,
    transitModes: requestedModes.join(','),
    numItineraries: String(maxTrips + 2),
    maxPreTransitTime: '1200',
    maxPostTransitTime: '1200',
  });

  if (accessible) {
    params.set('pedestrianProfile', 'WHEELCHAIR');
  }

  if (timeMode !== 'now' && dateTime) {
    const iso = toIsoForTransitous(dateTime);
    if (iso) {
      params.set('time', iso);
      params.set('arriveBy', timeMode === 'arr' ? 'true' : 'false');
    }
  }

  const data = await fetchTransitous(`/plan?${params.toString()}`, 6500);
  const itineraries = (data.itineraries || []).filter((it) => {
    const transitLegs = (it.legs || []).filter((leg) => leg.mode !== 'WALK');
    if (transitLegs.length === 0) return false;
    return transitLegs.every((leg) => {
      const m = mapTransitousLegMode(leg.mode);
      if (m === 'bus' || m === 'tram') return allowBus;
      if (m === 'train') return allowTrain;
      return true;
    });
  });

  return itineraries.slice(0, maxTrips).map((it, idx) => {
    const legs = it.legs || [];
    const transitLegs = legs.filter((l) => l.mode !== 'WALK');
    const railLegs = transitLegs.filter((l) => RAIL_MODES.has(l.mode));
    const hasRail = railLegs.length > 0;
    const hasBus = transitLegs.some((l) => mapTransitousLegMode(l.mode) === 'bus');
    const hasLongDistance = transitLegs.some((l) => l.mode === 'LONG_DISTANCE');
    const transfers = Math.max(0, transitLegs.length - 1);
    const durationMin = Math.max(1, Math.round((it.duration || 600) / 60));

    const maxDelayMin = legs.reduce((max, l) => {
      const d1 = calcDelayMin(l.scheduledStartTime, l.startTime);
      const d2 = calcDelayMin(l.scheduledEndTime, l.endTime);
      return Math.max(max, d1, d2);
    }, 0);

    const isRealtime = transitLegs.some((l) => l.realTime);
    const lineNames = transitLegs
      .map((l) => {
        const shortName = l.routeShortName || l.displayName || '';
        const m = mapTransitousLegMode(l.mode);
        if (!shortName) return m === 'train' ? 'Zug' : 'Bus';
        if (m === 'bus' && /^\d+[a-z]?$/i.test(shortName)) return `Bus ${shortName}`;
        return shortName;
      })
      .filter(Boolean);
    const providers = [
      ...new Set(transitLegs.map((l) => l.agencyName || (hasRail ? 'DB Regio' : 'ÖPNV'))),
    ];

    const alerts = [];
    const path = [];
    const steps = legs.map((leg) => {
      if (
        leg.from?.track &&
        leg.from?.scheduledTrack &&
        leg.from.track !== leg.from.scheduledTrack
      ) {
        alerts.push(
          `${leg.routeShortName || 'Zug'}: Gleiswechsel an ${leg.from.name} (Gleis ${leg.from.track} statt ${leg.from.scheduledTrack})`
        );
      }

      const fromCoords =
        typeof leg.from?.lat === 'number' && typeof leg.from?.lon === 'number'
          ? [leg.from.lat, leg.from.lon]
          : null;
      const toCoords =
        typeof leg.to?.lat === 'number' && typeof leg.to?.lon === 'number'
          ? [leg.to.lat, leg.to.lon]
          : null;

      const legPath = [];
      if (leg.legGeometry?.points) {
        const decoded = decodePolyline(leg.legGeometry.points, 7);
        const step = decoded.length > 100 ? Math.ceil(decoded.length / 80) : 1;
        for (let i = 0; i < decoded.length; i += step) {
          legPath.push(decoded[i]);
        }
        if (decoded.length > 0) legPath.push(decoded[decoded.length - 1]);
      } else {
        if (fromCoords) legPath.push(fromCoords);
        if (toCoords) legPath.push(toCoords);
      }
      if (legPath.length >= 2) path.push(...legPath);

      const mode = mapTransitousLegMode(leg.mode);
      const isWalk = mode === 'walk';
      const legMin = Math.max(1, Math.round((leg.duration || 60) / 60));
      const legDelay = calcDelayMin(leg.scheduledStartTime, leg.startTime);
      const depClock = formatClock(leg.startTime);
      const trackNote = leg.from?.track ? ` (Gl. ${leg.from.track})` : '';
      const rawLine = leg.routeShortName || leg.displayName || (mode === 'train' ? 'Regionalzug' : 'Bus');
      const lineTitle = mode === 'bus' && /^\d+[a-z]?$/i.test(rawLine) ? `Bus ${rawLine}` : rawLine;

      return {
        mode,
        label: isWalk
          ? `${legMin} Min zu Fuß bis ${leg.to?.name === 'END' ? to.shortName || 'Ziel' : leg.to?.name}`
          : `${lineTitle} ab ${depClock}${trackNote} → ${leg.to?.name}`,
        provider: isWalk ? 'Fußweg' : leg.agencyName || (mode === 'train' ? 'DB Regio' : 'ÖPNV'),
        durationMin: legMin,
        delayMin: legDelay,
        priceEur: 0,
        fromCoords,
        toCoords,
        path: legPath,
      };
    });

    const priceEur = estimateTransitFareEur(distKm, hasLongDistance);
    const kindLabel = hasRail && hasBus ? 'Bus & Bahn' : hasRail ? 'Nahverkehrszug' : 'Bus';

    return {
      id: `transit-del-${idx}-${it.startTime || idx}`,
      source: hasRail ? 'transitous-rail' : 'transitous-bus',
      category: 'fastest',
      badge:
        maxDelayMin > 2
          ? `${kindLabel} · +${maxDelayMin} Min`
          : isRealtime
          ? `${kindLabel} · Echtzeit`
          : `${kindLabel} (DELFI)`,
      name: lineNames.join(' + '),
      providers,
      durationMin,
      priceEur,
      transitPriceEur: priceEur,
      extraPriceEur: 0,
      dticketCovered: !hasLongDistance,
      transfers,
      accessible: true,
      accessibilityHints: accessible
        ? ['Stufenarme Fußwege (Rollstuhl-Profil) · Einstiegshilfe am Bahnhof ggf. anmelden']
        : [],
      co2Grams: Math.round(distKm * (hasRail ? 28 : 34)),
      departure: `${formatClock(it.startTime)} → ${formatClock(it.endTime)}`,
      departureTs: it.startTime ? Date.parse(it.startTime) : Date.now(),
      delayMin: maxDelayMin,
      isRealtime,
      isPublicTransit: true,
      alerts,
      color: maxDelayMin >= 5 ? '#f59e0b' : hasRail && !hasBus ? '#dc2626' : '#2563eb',
      steps,
      path: path.length >= 2 ? path : [fromCoords, toCoords],
    };
  });
}
