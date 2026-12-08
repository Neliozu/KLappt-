import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import StopSearchInput from './StopSearchInput';

import { KL_HBF_STOP as DEFAULT_DEPARTURE_STOP } from '../lib/constants';

export default function DepartureBoard({ stop, biasCoords = null }) {
  const [selectedStop, setSelectedStop] = useState(stop || DEFAULT_DEPARTURE_STOP);
  const [modeFilter, setModeFilter] = useState('all'); // 'all' | 'buses' | 'trains'
  const [departures, setDepartures] = useState([]);
  const [stationNote, setStationNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fetchedAt, setFetchedAt] = useState('');

  // Neuer Start in der Routensuche → Abfahrtsmonitor übernimmt die Haltestelle
  useEffect(() => {
    if (stop?.id) setSelectedStop(stop);
  }, [stop]);

  const requestRef = useRef(null);

  const activeStopId = selectedStop?.id || DEFAULT_DEPARTURE_STOP.id;

  const loadDepartures = useCallback(async () => {
    // Ältere, noch laufende Anfrage abbrechen – sonst kann eine langsame Antwort
    // für die vorherige Haltestelle die aktuelle überschreiben.
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const apiMode = modeFilter === 'trains' ? 'trains' : 'all';
      const limit = modeFilter === 'buses' ? 30 : 18;
      const res = await fetch(
        `/api/departures?stopId=${encodeURIComponent(activeStopId)}&mode=${apiMode}&limit=${limit}`,
        { signal: controller.signal }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rawDeps = data.departures || [];
      setDepartures(
        modeFilter === 'buses'
          ? rawDeps.filter((d) => d.mode === 'bus' || d.mode === 'tram').slice(0, 18)
          : rawDeps
      );
      setStationNote(
        data.isFallbackStation && data.stationName
          ? `Kein Bahnhof an gewählter Position – zeige ${data.stationName}`
          : ''
      );
      setFetchedAt(
        new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      );
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setError('Abfahrten konnten nicht geladen werden.');
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }, [activeStopId, modeFilter]);

  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    loadDepartures();
  }, [loadDepartures]);

  return (
    <div className="flex flex-col">
      {/* Station Search & Filter Header */}
      <div className="border-b border-[#d7e2ee] bg-[#f4f7fa] p-4">
        <StopSearchInput
          label="Station"
          value={selectedStop}
          onSelect={setSelectedStop}
          biasCoords={biasCoords}
          placeholder="Haltestelle oder Bahnhof suchen…"
          dotClass="bg-[#042449]"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setModeFilter('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                modeFilter === 'all'
                  ? 'bg-[#042449] text-white'
                  : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
              }`}
            >
              Alle Linien
            </button>
            <button
              type="button"
              onClick={() => setModeFilter('buses')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                modeFilter === 'buses'
                  ? 'bg-[#042449] text-white'
                  : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
              }`}
            >
              Nur Busse
            </button>
            <button
              type="button"
              onClick={() => setModeFilter('trains')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                modeFilter === 'trains'
                  ? 'bg-[#d81920] text-white'
                  : 'border border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#eef3f8]'
              }`}
            >
              Nur Regionalzüge
            </button>
          </div>

          <button
            type="button"
            onClick={loadDepartures}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1 text-xs font-medium text-[#042449] transition hover:bg-[#eef3f8] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{fetchedAt ? `${fetchedAt} Uhr` : 'Aktualisieren'}</span>
          </button>
        </div>

        {stationNote && (
          <p className="mt-2.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
            {stationNote}
          </p>
        )}
      </div>

      {/* Departures list */}
      {loading && departures.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Lade Abfahrten…</span>
        </div>
      ) : error ? (
        <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          {error}
        </div>
      ) : departures.length === 0 ? (
        <div className="py-10 text-center text-xs text-neutral-500">
          Keine bevorstehenden Abfahrten gefunden.
        </div>
      ) : (
        <div className="divide-y divide-neutral-100">
          {departures.map((dep) => {
            const isDelayed = dep.delayMin >= 2;
            return (
              <div
                key={dep.id}
                className={`px-4 py-3 transition hover:bg-[#f4f7fa]/60 ${
                  dep.cancelled ? 'bg-red-50/50' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`tabular inline-flex h-6 min-w-[44px] shrink-0 items-center justify-center rounded px-1.5 text-[11px] font-bold tracking-tight text-white ${
                        dep.mode === 'train' ? 'bg-[#d81920]' : 'bg-[#042449]'
                      }`}
                    >
                      {dep.line}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[#042449]">
                        {dep.destination}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6989ab]">
                        {dep.platform && (
                          <span className={dep.platformChanged ? 'font-semibold text-amber-700' : ''}>
                            Gl. {dep.platform}
                            {dep.platformChanged ? ` (statt ${dep.plannedPlatform})` : ''}
                          </span>
                        )}
                        {dep.platform && <span>·</span>}
                        <span className="truncate">{dep.operator}</span>
                      </div>
                    </div>
                  </div>

                  <div className="tabular shrink-0 text-right">
                    <div
                      className={`text-sm font-semibold ${
                        dep.cancelled ? 'text-[#d81920] line-through' : 'text-[#042449]'
                      }`}
                    >
                      {dep.estimatedTime || dep.plannedTime}
                    </div>
                    {dep.cancelled ? (
                      <div className="text-[11px] font-semibold text-[#d81920]">Ausfall</div>
                    ) : isDelayed ? (
                      <div className="text-[11px] font-semibold text-amber-700">
                        +{dep.delayMin} Min
                      </div>
                    ) : dep.isRealtime ? (
                      <div className="text-[11px] text-emerald-700">Pünktlich</div>
                    ) : (
                      <div className="text-[11px] text-neutral-400">Plan</div>
                    )}
                  </div>
                </div>

                {dep.alerts && dep.alerts.length > 0 && (
                  <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-800">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{dep.alerts[0]}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
