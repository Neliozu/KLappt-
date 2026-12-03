import {
  PROVIDERS,
  applyTimeWindowLabel,
  buildMultimodalComplements,
  buildWalkOnlyResult,
  finalizeTripRoutes,
  mergeTransitJourneys,
} from './providers/registry.js';

function haversineMeters(c1, c2) {
  if (!c1 || !c2 || c1.length < 2 || c2.length < 2) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(c2[0] - c1[0]);
  const dLon = toRad(c2[1] - c1[1]);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(c1[0])) * Math.cos(toRad(c2[0])) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidCoords(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function clampString(value, maxLen = 120) {
  return String(value || '').trim().slice(0, maxLen);
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sendJson(res, status, payload, cacheSeconds = 0) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cacheSeconds > 0) {
    res.setHeader('Cache-Control', `public, max-age=${cacheSeconds}`);
  }
  res.end(JSON.stringify(payload));
}

let disruptionsCache = { ts: 0, payload: null };

export function mobilityApiPlugin() {
  return {
    name: 'ko-mobilitaet-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next();

        try {
          const url = new URL(req.url, 'http://localhost');
          const { pathname, searchParams } = url;

          // GET /api/providers
          if (pathname === '/api/providers') {
            const list = Object.values(PROVIDERS).map(({ id, name, modes, status }) => ({
              id,
              name,
              modes,
              status,
            }));
            return sendJson(res, 200, { providers: list });
          }

          // GET /api/stops?q=...&lat=...&lng=...
          if (pathname === '/api/stops') {
            const q = clampString(searchParams.get('q'), 120);
            const lat = Number(searchParams.get('lat'));
            const lng = Number(searchParams.get('lng'));
            const refCoords = isValidCoords(lat, lng) ? [lat, lng] : undefined;
            const stops = await PROVIDERS.vrn.searchStops(q, refCoords);
            return sendJson(res, 200, { query: q, stops });
          }

          // GET /api/reverse-geocode?lat=...&lng=...
          if (pathname === '/api/reverse-geocode') {
            const lat = Number(searchParams.get('lat'));
            const lng = Number(searchParams.get('lng'));
            if (!isValidCoords(lat, lng)) {
              return sendJson(res, 400, { error: 'Valid lat and lng are required' });
            }
            try {
              const nomRes = await fetch(
                `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=de`,
                { headers: { 'User-Agent': 'KLappt-Kaiserslautern/1.0' } }
              );
              if (nomRes.ok) {
                const nom = await nomRes.json();
                const a = nom.address || {};
                const street = [a.road || a.pedestrian || a.footway || a.neighbourhood, a.house_number]
                  .filter(Boolean)
                  .join(' ');
                const city = a.city || a.town || a.village || a.municipality || '';
                const name = [street, city].filter(Boolean).join(', ') || nom.display_name || 'Aktueller Standort';
                const shortName = street || city || 'Mein Standort';
                return sendJson(res, 200, { name, shortName, lat, lng });
              }
            } catch {
              // Fallback below
            }
            return sendJson(res, 200, {
              name: `Standort (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
              shortName: 'Mein Standort',
              lat,
              lng,
            });
          }

          // GET /api/departures?stopId=...&mode=all|trains
          if (pathname === '/api/departures') {
            const stopId = clampString(searchParams.get('stopId'), 120);
            const rawMode = clampString(searchParams.get('mode'), 20);
            const mode = rawMode === 'trains' ? 'trains' : 'all';
            const limit = clampInt(searchParams.get('limit') || 16, 16, 1, 50);
            if (!stopId) return sendJson(res, 400, { error: 'stopId is required' });

            if (mode === 'trains') {
              const railResult = await PROVIDERS.trains.getDepartures(stopId, limit);
              return sendJson(res, 200, {
                stopId,
                mode,
                source: 'transitous-rail',
                stationName: railResult.stationName,
                isFallbackStation: railResult.isFallbackStation,
                fetchedAt: new Date().toISOString(),
                departures: railResult.departures,
              });
            }

            let departures = [];
            let stationName = null;
            let isFallbackStation = false;
            try {
              departures = await PROVIDERS.vrn.getDepartures(stopId, limit);
            } catch {
              departures = [];
            }

            // If user selected a private address or empty stop, fall back to KL Hbf
            if (departures.length === 0 && stopId !== 'de:07312:9035') {
              departures = await PROVIDERS.vrn.getDepartures('de:07312:9035', limit);
              stationName = 'Kaiserslautern, Hbf';
              isFallbackStation = true;
            }

            return sendJson(res, 200, {
              stopId,
              mode,
              source: 'vrn-live',
              stationName,
              isFallbackStation,
              fetchedAt: new Date().toISOString(),
              departures,
            });
          }

          // GET /api/disruptions (Bus: Ausfall oder >=10 Min; Zug Ab-/Ankunft KL: Ausfall oder >=20 Min)
          if (pathname === '/api/disruptions') {
            if (disruptionsCache.payload && Date.now() - disruptionsCache.ts < 25_000) {
              return sendJson(res, 200, disruptionsCache.payload, 20);
            }

            const [railRes, hbfRes, stiftsRes, uniRes, einRes] = await Promise.allSettled([
              PROVIDERS.trains.getDisruptionsKL(),
              PROVIDERS.vrn.getDepartures('de:07312:9035', 35),
              PROVIDERS.vrn.getDepartures('de:07312:91291', 25),
              PROVIDERS.vrn.getDepartures('de:07312:91311', 20),
              PROVIDERS.vrn.getDepartures('de:07312:9085', 15),
            ]);

            const railData =
              railRes.status === 'fulfilled' ? railRes.value : { checkedCount: 0, items: [] };
            const vrnDeps = [
              ...(hbfRes.status === 'fulfilled' ? hbfRes.value || [] : []),
              ...(stiftsRes.status === 'fulfilled' ? stiftsRes.value || [] : []),
              ...(uniRes.status === 'fulfilled' ? uniRes.value || [] : []),
              ...(einRes.status === 'fulfilled' ? einRes.value || [] : []),
            ];

            const vrnIssues = vrnDeps.filter((dep) => {
              if (dep.mode === 'train') {
                return dep.cancelled || dep.delayMin >= 20;
              }
              // Bus / Tram: ab 10 Min Verspätung oder Ausfall
              return dep.cancelled || dep.delayMin >= 10;
            });

            const seen = new Set();
            const issues = [];
            for (const dep of [...railData.items, ...vrnIssues]) {
              const key = `${dep.mode}|${dep.line}|${dep.destination}|${dep.plannedTime}`;
              if (seen.has(key)) continue;
              seen.add(key);
              issues.push(dep);
            }

            issues.sort((a, b) => {
              if (Boolean(a.cancelled) !== Boolean(b.cancelled)) return a.cancelled ? -1 : 1;
              return (b.delayMin || 0) - (a.delayMin || 0);
            });

            const payload = {
              fetchedAt: new Date().toISOString(),
              checkedCount: railData.checkedCount + vrnDeps.length,
              disruptions: issues.slice(0, 20),
            };
            disruptionsCache = { ts: Date.now(), payload };
            return sendJson(res, 200, payload, 20);
          }

          // GET /api/gbfs/vehicles?lat=...&lng=...
          if (pathname === '/api/gbfs/vehicles') {
            const lat = Number(searchParams.get('lat'));
            const lng = Number(searchParams.get('lng'));
            const center = isValidCoords(lat, lng) ? [lat, lng] : [49.4401, 7.7716];
            const data = await PROVIDERS.gbfs.getMapVehicles(center, 45);
            return sendJson(res, 200, data, 30);
          }

          // GET /api/trips?from=...&to=...&accessible=0|1&maxWalkMeters=350
          if (pathname === '/api/trips') {
            const fromId = clampString(searchParams.get('from'), 120);
            const toId = clampString(searchParams.get('to'), 120);
            const accessible = searchParams.get('accessible') === '1';
            const rawTimeMode = clampString(searchParams.get('timeMode'), 10);
            const timeMode = rawTimeMode === 'dep' || rawTimeMode === 'arr' ? rawTimeMode : 'now';
            const dateTime = clampString(searchParams.get('dateTime'), 32);
            const excludedModes = new Set(
              clampString(searchParams.get('exclude'), 80)
                .split(',')
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
            );
            const maxWalkMeters = clampInt(searchParams.get('maxWalkMeters') || 350, 350, 150, 1500);
            const fromName = clampString(searchParams.get('fromName'), 120) || 'Start';
            const toName = clampString(searchParams.get('toName'), 120) || 'Ziel';
            const fromLat = Number(searchParams.get('fromLat'));
            const fromLng = Number(searchParams.get('fromLng'));
            const toLat = Number(searchParams.get('toLat'));
            const toLng = Number(searchParams.get('toLng'));

            if (!fromId || !toId) {
              return sendJson(res, 400, { error: 'from and to parameters are required' });
            }

            const initialFrom = {
              id: fromId,
              shortName: fromName,
              coords: isValidCoords(fromLat, fromLng) ? [fromLat, fromLng] : null,
            };
            const initialTo = {
              id: toId,
              shortName: toName,
              coords: isValidCoords(toLat, toLng) ? [toLat, toLng] : null,
            };

            // Strikte Laufbar-Regel: Ist die Strecke <= maxWalkMeters, wird NUR Laufen angezeigt
            if (initialFrom.coords && initialTo.coords) {
              const estWalkDistM = haversineMeters(initialFrom.coords, initialTo.coords) * 1.18;
              if (estWalkDistM <= maxWalkMeters) {
                const walkOnly = await buildWalkOnlyResult(
                  initialFrom,
                  initialTo,
                  estWalkDistM,
                  maxWalkMeters
                );
                return sendJson(res, 200, {
                  source: 'walk-only',
                  fetchedAt: new Date().toISOString(),
                  from: initialFrom,
                  to: initialTo,
                  ...walkOnly,
                  routes: applyTimeWindowLabel(walkOnly.routes, timeMode, dateTime),
                });
              }
            }

            const effectiveExcludedModes = new Set(excludedModes);
            if (accessible) {
              effectiveExcludedModes.add('scooter');
              effectiveExcludedModes.add('bike');
            }

            const [vrnRes, initialUberRes, initialGbfsRes, initialTrainsRes] =
              await Promise.allSettled([
                excludedModes.has('bus') && excludedModes.has('train')
                  ? Promise.resolve({ journeys: [], fetchedAt: new Date().toISOString() })
                  : PROVIDERS.vrn.getTrips(fromId, toId, {
                      accessible,
                      count: 5,
                      excludedModes,
                      timeMode,
                      dateTime,
                      maxWalkMeters,
                    }),
                !excludedModes.has('uber') && initialFrom.coords && initialTo.coords
                  ? PROVIDERS.uber.getEstimate(initialFrom, initialTo)
                  : Promise.resolve(null),
                initialFrom.coords && initialTo.coords
                  ? PROVIDERS.gbfs.getRoutes(initialFrom, initialTo, maxWalkMeters, effectiveExcludedModes)
                  : Promise.resolve(null),
                !(excludedModes.has('bus') && excludedModes.has('train')) &&
                initialFrom.coords &&
                initialTo.coords
                  ? PROVIDERS.trains.getTrips(initialFrom, initialTo, 4, {
                      timeMode,
                      dateTime,
                      excludedModes,
                      accessible,
                    })
                  : Promise.resolve([]),
              ]);

            const vrnResult =
              vrnRes.status === 'fulfilled'
                ? vrnRes.value
                : { journeys: [], fetchedAt: new Date().toISOString() };
            const initialUber =
              initialUberRes.status === 'fulfilled' ? initialUberRes.value : null;
            const initialGbfs =
              initialGbfsRes.status === 'fulfilled' ? initialGbfsRes.value : null;
            const initialTrains =
              initialTrainsRes.status === 'fulfilled' ? initialTrainsRes.value : [];

            const firstPath = vrnResult.journeys[0]?.path || [];
            const fromObj = {
              ...initialFrom,
              coords: initialFrom.coords || firstPath[0] || [49.4363, 7.7689],
            };
            const toObj = {
              ...initialTo,
              coords: initialTo.coords || firstPath[firstPath.length - 1] || [49.4254, 7.7556],
            };

            // Zweiter Check falls Koordinaten erst aus VRN-Ergebnis kamen
            const resolvedWalkDistM = haversineMeters(fromObj.coords, toObj.coords) * 1.18;
            if (resolvedWalkDistM <= maxWalkMeters) {
              const walkOnly = await buildWalkOnlyResult(
                fromObj,
                toObj,
                resolvedWalkDistM,
                maxWalkMeters
              );
              return sendJson(res, 200, {
                source: 'walk-only',
                fetchedAt: new Date().toISOString(),
                from: fromObj,
                to: toObj,
                ...walkOnly,
                routes: applyTimeWindowLabel(walkOnly.routes, timeMode, dateTime),
              });
            }

            const [uberData, gbfsData, trainRoutes] = await Promise.all([
              excludedModes.has('uber')
                ? Promise.resolve(null)
                : initialUber
                ? Promise.resolve(initialUber)
                : PROVIDERS.uber.getEstimate(fromObj, toObj).catch(() => null),
              initialGbfs
                ? Promise.resolve(initialGbfs)
                : PROVIDERS.gbfs
                    .getRoutes(fromObj, toObj, maxWalkMeters, effectiveExcludedModes)
                    .catch(() => null),
              excludedModes.has('bus') && excludedModes.has('train')
                ? Promise.resolve([])
                : initialTrains.length > 0 || (initialFrom.coords && initialTo.coords)
                ? Promise.resolve(initialTrains)
                : PROVIDERS.trains
                    .getTrips(fromObj, toObj, 4, { timeMode, dateTime, excludedModes, accessible })
                    .catch(() => []),
            ]);

            const combinedTransit = mergeTransitJourneys(vrnResult.journeys, trainRoutes);

            // Intermodale Mobilitätsketten (Dott / VRNnextbike + Bus/Zug) falls Vor-/Nachlauf > maxWalkMeters
            const intermodalChains = await PROVIDERS.gbfs
              .buildIntermodalChains(combinedTransit, fromObj, toObj, maxWalkMeters, effectiveExcludedModes)
              .catch(() => []);

            const { extraRoutes, disruption } = buildMultimodalComplements(
              fromObj,
              toObj,
              combinedTransit,
              uberData,
              gbfsData,
              excludedModes
            );

            const finalRoutes = finalizeTripRoutes(
              { intermodalChains, transitJourneys: combinedTransit, extraRoutes },
              maxWalkMeters,
              timeMode,
              dateTime
            );

            return sendJson(res, 200, {
              source: 'vrn-live',
              fetchedAt: vrnResult.fetchedAt,
              walkOnly: false,
              maxWalkMeters,
              from: fromObj,
              to: toObj,
              gbfsMeta: gbfsData?.meta || null,
              routes: finalRoutes,
              disruption,
            });
          }

          return sendJson(res, 404, { error: 'Unknown API endpoint' });
        } catch (err) {
          console.error('[ko-mobilitaet-api]', err);
          return sendJson(res, 502, {
            error: 'Live-API vorübergehend nicht erreichbar',
          });
        }
      });
    },
  };
}
