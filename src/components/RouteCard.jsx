import { Accessibility, AlertTriangle, ExternalLink } from 'lucide-react';
import ModeIcon from './ModeIcon';
import { getModeStyle } from '../lib/modeStyles';
import { formatEstimatedPrice, formatEuro } from '../lib/format';

export default function RouteCard({ route, isSelected, accessibleOnly, onSelect, onOpenDetails }) {
  const steps = route.steps || [];
  const providers = route.providers || [];

  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer px-4 py-3.5 transition ${
        isSelected
          ? 'border-l-[3px] border-l-[#d81920] bg-[#f4f7fa]'
          : 'border-l-[3px] border-l-transparent hover:bg-[#f4f7fa]/60'
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
            style={{ backgroundColor: route.color }}
          />
          <h3 className="truncate text-sm font-semibold text-neutral-900">
            <button
              type="button"
              aria-pressed={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                onSelect();
              }}
              className="truncate text-left outline-none focus-visible:underline"
              title="Auf der Karte zeigen"
            >
              {route.name}
            </button>
          </h3>
        </div>
        <div className="tabular flex shrink-0 items-baseline gap-2.5">
          <span className="text-sm font-semibold text-neutral-900">{route.durationMin} Min</span>
          <span className="flex items-baseline gap-1.5 text-sm font-semibold text-neutral-900">
            {route.dticketApplied && route.originalPriceEur > route.priceEur && (
              <span className="text-[11px] font-normal text-neutral-400 line-through">
                {formatEuro(route.originalPriceEur)}
              </span>
            )}
            <span className={route.dticketApplied ? 'text-emerald-700' : ''}>
              {formatEstimatedPrice(route.priceEur)}
            </span>
          </span>
        </div>
      </div>

      <div className="tabular mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500">
        <span>{route.departure}</span>
        <span>·</span>
        <span>
          {route.transfers === 0
            ? 'Direkt'
            : `${route.transfers} Umstieg${route.transfers > 1 ? 'e' : ''}`}
        </span>
        {route.delayMin > 0 && (
          <span className="font-semibold text-amber-700">· +{route.delayMin} Min</span>
        )}
        {route.accessible && (
          <span className="inline-flex items-center gap-0.5">
            · <Accessibility className="h-3 w-3" /> Barrierearm
          </span>
        )}
      </div>

      {route.priceDisclaimer && (
        <p className="mt-1 text-[11px] text-neutral-500">{route.priceDisclaimer}</p>
      )}

      {route.alerts?.length > 0 && (
        <div className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{route.alerts[0]}</span>
        </div>
      )}

      {accessibleOnly && route.accessibilityHints?.length > 0 && (
        <div className="mt-2 flex items-start gap-1.5 rounded-md border border-sky-200 bg-sky-50/80 px-2.5 py-1.5 text-[11px] text-sky-900">
          <Accessibility className="mt-0.5 h-3 w-3 shrink-0 text-sky-700" />
          <span>{route.accessibilityHints.join(' · ')}</span>
        </div>
      )}

      {/* Kompakter Fahrzeugketten-Überblick bei mehreren Abschnitten */}
      {steps.length > 1 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1">
          {steps.map((st, idx) => {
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
                {idx < steps.length - 1 && <span className="text-[10px] text-neutral-400">→</span>}
              </span>
            );
          })}
        </div>
      )}

      {/* Abschnitte mit farbigen Indikatoren passend zur Karte */}
      <div className="mt-2.5 space-y-1.5 border-l-2 border-neutral-200 pl-3">
        {steps.map((st, idx) => {
          const ms = getModeStyle(st.mode, st.provider);
          return (
            <div key={idx} className="flex items-center justify-between gap-2 text-xs text-neutral-700">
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
                  <span className="mr-1 font-medium text-amber-700">+{st.delayMin}m</span>
                )}
                {st.durationMin} Min
              </span>
            </div>
          );
        })}
      </div>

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
          {providers.join(' · ')}
        </span>
        {route.isWalkOnly ? (
          <span className="text-xs font-medium text-emerald-700">Direkt zu Fuß</span>
        ) : route.bookingType === 'deeplink' && route.deeplinkUrl ? (
          <a
            href={route.deeplinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0a366b]"
          >
            <span>{route.deeplinkLabel || 'Beim Anbieter öffnen'}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetails();
            }}
            className="shrink-0 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0a366b]"
          >
            Details & Tickets
          </button>
        )}
      </div>
    </div>
  );
}
