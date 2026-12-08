import { Accessibility, ExternalLink } from 'lucide-react';
import { formatEstimatedPrice, formatEuro } from '../lib/format';

export default function AlternativeCard({ alt, isSelected, onSelect, onOpenDetails }) {
  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer px-4 py-3.5 transition ${
        isSelected
          ? 'border-l-[3px] border-l-neutral-900 bg-neutral-50/90'
          : 'border-l-[3px] border-l-transparent hover:bg-neutral-50/50'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: alt.color }} />
            <button
              type="button"
              aria-pressed={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                onSelect();
              }}
              className="text-left text-sm font-semibold text-neutral-900 outline-none focus-visible:underline"
              title="Auf der Karte zeigen"
            >
              {alt.name}
            </button>
          </div>
          {alt.pickupInfo && <p className="mt-0.5 text-xs text-neutral-600">{alt.pickupInfo}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold text-emerald-700">{alt.timeSavedMin} Min schneller</span>
            {alt.accessible && (
              <span className="inline-flex items-center gap-0.5 text-neutral-600">
                · <Accessibility className="h-3 w-3" /> Barrierearm
              </span>
            )}
          </div>
        </div>

        <div className="tabular shrink-0 text-right">
          <div className="text-sm font-semibold text-neutral-900">{alt.durationMin} Min</div>
          <div className="text-sm font-semibold text-neutral-900">
            {formatEstimatedPrice(alt.priceEur)}
          </div>
          {alt.normalPriceEur > 0 && (
            <div className="text-[11px] text-neutral-400 line-through">
              ca. {formatEuro(alt.normalPriceEur)}
            </div>
          )}
        </div>
      </div>

      {alt.priceDisclaimer && (
        <p className="mt-1 text-[11px] text-neutral-500">{alt.priceDisclaimer}</p>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] text-neutral-500">{alt.provider}</span>
        {alt.bookingType === 'deeplink' && alt.deeplinkUrl ? (
          <a
            href={alt.deeplinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-neutral-800"
          >
            <span>{alt.deeplinkLabel || 'Beim Anbieter öffnen'}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetails();
            }}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-neutral-800"
          >
            Details
          </button>
        )}
      </div>
    </div>
  );
}
