import { Bookmark, Trash2 } from 'lucide-react';
import { formatEstimatedPrice } from '../lib/format';

export default function SavedTripsTab({ trips, onRemove, isLoggedIn }) {
  if (trips.length === 0) {
    return (
      <div className="p-4">
        <div className="rounded-lg border border-dashed border-neutral-300 py-10 text-center">
          <Bookmark className="mx-auto h-7 w-7 text-neutral-300" />
          <p className="mt-2 text-sm font-medium text-neutral-700">Noch nichts gemerkt</p>
          <p className="mt-1 px-6 text-xs text-neutral-500">
            Öffne eine Verbindung und tippe auf „Verbindung merken“.
            {!isLoggedIn && ' Ohne Konto bleibt die Liste nur auf diesem Gerät gespeichert.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      {trips.map((t) => (
        <div key={t.id} className="rounded-lg border border-neutral-200 bg-white p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {t.savedAt && (
                <p className="tabular text-[11px] font-medium text-neutral-500">
                  Gemerkt um {t.savedAt} Uhr
                </p>
              )}
              <h3 className="mt-0.5 text-sm font-semibold text-neutral-900">{t.title}</h3>
              <p className="text-xs text-neutral-600">{t.routeLabel}</p>
              {t.pickupInfo && <p className="mt-1 text-xs text-neutral-500">{t.pickupInfo}</p>}
            </div>
            <button
              type="button"
              onClick={() => onRemove(t)}
              className="shrink-0 rounded-md p-1.5 text-neutral-400 transition hover:bg-red-50 hover:text-red-700"
              aria-label={`${t.title} aus der Merkliste entfernen`}
              title="Entfernen"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          <div className="tabular mt-2.5 flex items-center justify-between border-t border-neutral-100 pt-2 text-xs text-neutral-500">
            <span className="truncate">{t.provider}</span>
            <span className="shrink-0 font-semibold text-neutral-900">
              {t.durationMin ? `${t.durationMin} Min · ` : ''}
              {formatEstimatedPrice(t.priceEur)}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
