import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X } from 'lucide-react';

export default function LiveDisruptionFeed({ onSelectDisruption, injectedTestDisruption = null }) {
  const [disruptions, setDisruptions] = useState([]);
  const [checkedCount, setCheckedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchedAt, setFetchedAt] = useState('');
  const [showInfo, setShowInfo] = useState(false);

  const visibleDisruptions = injectedTestDisruption
    ? [injectedTestDisruption, ...disruptions]
    : disruptions;

  const loadDisruptions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/disruptions');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setDisruptions(data.disruptions || []);
      setCheckedCount(data.checkedCount || 0);
      setFetchedAt(
        new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      );
    } catch {
      setDisruptions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDisruptions();
  }, [loadDisruptions]);

  return (
    <div className="border-b border-[#d7e2ee] bg-white">
      <div className="border-b border-neutral-100 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#042449]">
              Aktuelle Live-Störungen in KL
            </h3>
            <p className="mt-0.5 text-[11px] text-[#6989ab]">
              Echtzeit-Prüfung Kaiserslautern{fetchedAt ? ` · ${fetchedAt} Uhr` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={loadDisruptions}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-[#d7e2ee] bg-white px-2 py-1 text-[11px] font-medium text-[#042449] hover:bg-[#f4f7fa] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Prüfen</span>
          </button>
        </div>

        {/* Info Trigger */}
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6989ab] transition hover:text-[#042449]"
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>Was wird hier aufgeführt?</span>
          </button>

          {showInfo && (
            <div className="mt-2 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] p-3 text-xs leading-relaxed text-[#042449]">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">
                  Störungen werden ab folgenden Werten hier angezeigt:
                </p>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  className="rounded p-0.5 text-[#6989ab] hover:bg-white hover:text-[#042449]"
                  aria-label="Info schließen"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <ul className="mt-1 space-y-0.5 text-[#042449]/90">
                <li>Bus – Ab 10min+ Verspätung oder bei Ausfall</li>
                <li>Zug – Ab 20min+ Verspätung oder Ausfall</li>
              </ul>
              <p className="mt-2 text-[#042449]/80">
                Wenn ihr Zug/Bus hier nicht aufgeführt wurde, liegt seine Verspätung entweder unter
                dem Grenzwert oder er ist durch das System geschlüpft! In beiden Fällen können Sie
                oben den Start- und Endpunkt Ihrer Verbindung manuell eintragen, sodass wir Ihnen
                Alternativen für Ihre Linie zeigen können.
              </p>
            </div>
          )}
        </div>
      </div>

      {loading && visibleDisruptions.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-[#6989ab]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Prüfe Live-Verbindungen in Kaiserslautern…</span>
        </div>
      ) : visibleDisruptions.length === 0 ? (
        <div className="flex items-center gap-2.5 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>
            Aktuell keine größeren Störungen in Kaiserslautern gemeldet
            {checkedCount > 0 ? ` (${checkedCount} Live-Fahrten geprüft)` : ''}.
          </span>
        </div>
      ) : (
        <div className="max-h-56 divide-y divide-neutral-100 overflow-y-auto">
          {visibleDisruptions.map((item) => (
            <div
              key={item.id}
              className={`flex items-center justify-between gap-2 px-4 py-2.5 transition hover:bg-[#f4f7fa] ${
                item.isTest ? 'bg-amber-50/50' : ''
              }`}
            >
              <div className="flex min-w-0 items-start gap-2">
                <span
                  className={`tabular mt-0.5 inline-flex h-5 min-w-[40px] shrink-0 items-center justify-center rounded px-1.5 text-[10px] font-bold text-white ${
                    item.mode === 'train' ? 'bg-[#d81920]' : 'bg-[#042449]'
                  }`}
                >
                  {item.line}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[#042449]">
                      → {item.destination}
                    </span>
                    {item.isTest && (
                      <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.2 text-[10px] font-semibold text-amber-800">
                        Test
                      </span>
                    )}
                  </div>
                  <div className="tabular flex flex-wrap items-center gap-1.5 text-[11px]">
                    {item.cancelled ? (
                      <span className="font-semibold text-[#d81920]">Fällt aus</span>
                    ) : item.delayMin >= 10 ? (
                      <span className="font-semibold text-amber-700">
                        +{item.delayMin} Min ({item.estimatedTime})
                      </span>
                    ) : null}
                    {item.platformChanged && (
                      <span className="font-medium text-amber-700">
                        · Gl. {item.platform} (statt {item.plannedPlatform})
                      </span>
                    )}
                    {!item.cancelled && item.delayMin < 10 && !item.platformChanged && item.alerts?.[0] && (
                      <span className="inline-flex items-center gap-1 text-amber-800">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span className="truncate">{item.alerts[0]}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectDisruption?.(item)}
                className="shrink-0 rounded border border-[#d7e2ee] bg-white px-2.5 py-1 text-[11px] font-medium text-[#042449] transition hover:border-[#042449] hover:bg-[#042449] hover:text-white"
              >
                Alternativen
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
