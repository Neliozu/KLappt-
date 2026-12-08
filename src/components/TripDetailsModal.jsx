import { useEffect } from 'react';
import { Bookmark, BookmarkCheck, ExternalLink, Info, X } from 'lucide-react';
import { getBookingOptions } from '../lib/providerLinks';
import { formatEstimatedPrice, formatEuro } from '../lib/format';

/**
 * Ersetzt die frühere „Direktbuchung“. KLappt verkauft keine Tickets –
 * der Dialog zeigt die Verbindung und leitet zu den echten Anbietern weiter.
 */
export default function TripDetailsModal({
  item,
  scenario,
  hasDeutschlandticket = false,
  isSaved = false,
  onSave,
  onClose,
}) {
  useEffect(() => {
    if (!item) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  const fromLabel = scenario?.from?.shortName || scenario?.from?.name || 'Start';
  const toLabel = scenario?.to?.shortName || scenario?.to?.name || 'Ziel';
  const { links, notes } = getBookingOptions(item, { hasDeutschlandticket });
  const priceText = item.dticketApplied && item.priceEur === 0
    ? '0,00 € (Deutschlandticket)'
    : formatEstimatedPrice(item.priceEur);

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="trip-details-title"
        className="w-full max-w-md overflow-hidden rounded-t-xl border border-neutral-200 bg-white shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-neutral-500">Verbindung & Tickets</p>
            <h3 id="trip-details-title" className="truncate text-base font-semibold text-neutral-900">
              {item.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Schließen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3.5 text-sm">
            <div className="flex items-center justify-between gap-2 font-medium text-neutral-900">
              <span className="truncate">
                {fromLabel} → {toLabel}
              </span>
              <span className="tabular shrink-0 text-neutral-600">
                {item.durationMin} Min · {priceText}
              </span>
            </div>
            {item.pickupInfo && <p className="mt-1 text-xs text-neutral-600">{item.pickupInfo}</p>}
            {item.steps?.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-neutral-200 pt-2.5">
                {item.steps.map((s, idx) => (
                  <li
                    key={idx}
                    className="flex items-center justify-between gap-2 text-xs text-neutral-700"
                  >
                    <span className="truncate">{s.label}</span>
                    <span className="tabular shrink-0 font-medium text-neutral-900">
                      {s.priceEur > 0 ? `ca. ${formatEuro(s.priceEur)}` : `${s.durationMin} Min`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>
              KLappt verkauft keine Tickets. Preise sind Schätzungen – verbindlich ist nur der Preis
              beim jeweiligen Anbieter.
            </p>
          </div>

          {(links.length > 0 || notes.length > 0) && (
            <div>
              <p className="mb-2 text-xs font-medium text-neutral-600">Ticket / Ausleihe</p>
              <div className="space-y-2">
                {links.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 px-3.5 py-2.5 transition hover:border-[#042449] hover:bg-[#f4f7fa]"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-neutral-900">{link.label}</span>
                      {link.note && (
                        <span className="block text-xs text-neutral-500">{link.note}</span>
                      )}
                    </span>
                    <ExternalLink className="h-4 w-4 shrink-0 text-neutral-500" />
                  </a>
                ))}
                {notes.map((note) => (
                  <p key={note} className="text-xs text-neutral-600">
                    {note}
                  </p>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => onSave(item)}
            disabled={isSaved}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#042449] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#0a366b] disabled:cursor-default disabled:bg-emerald-700"
          >
            {isSaved ? (
              <>
                <BookmarkCheck className="h-4 w-4" />
                <span>Gemerkt</span>
              </>
            ) : (
              <>
                <Bookmark className="h-4 w-4" />
                <span>Verbindung merken</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
