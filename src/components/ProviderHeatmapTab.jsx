import { Activity, ArrowUpRight, Building2, TrendingUp, Users } from 'lucide-react';
import { PROVIDER_HOTSPOTS } from '../data/klMobilityData';

export default function ProviderHeatmapTab({ disruptionActive }) {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-slate-900 p-4 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
          <Building2 className="h-4 w-4" />
          <span>B2B & Stadt KL · Anbieter-Cockpit</span>
        </div>
        <h3 className="mt-1 text-base font-bold">
          Warum SWK, VRNnextbike & E-Scooter-Anbieter mitmachen
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">
          Verspätungs- und Nachfragedaten aus dem ÖPNV werden anonymisiert in Echtzeit geteilt.
          Anbieter gewinnen neue Kunden <strong>ohne Werbekosten</strong> und steuern ihre Flotten
          bedarfsgerecht.
        </p>

        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-white/10 p-2">
            <p className="text-lg font-bold text-emerald-400">{disruptionActive ? '58' : '34'}</p>
            <p className="text-[10px] text-slate-300">Aktive Umsteiger</p>
          </div>
          <div className="rounded-xl bg-white/10 p-2">
            <p className="text-lg font-bold text-amber-400">+194 €</p>
            <p className="text-[10px] text-slate-300">Partner-Umsatz/h</p>
          </div>
          <div className="rounded-xl bg-white/10 p-2">
            <p className="text-lg font-bold text-sky-400">100 %</p>
            <p className="text-[10px] text-slate-300">GTFS-RT / GBFS</p>
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
          <Activity className="h-3.5 w-3.5 text-rose-500" />
          Live-Bedarfsspitzen in Kaiserslautern
        </h4>

        {PROVIDER_HOTSPOTS.map((hs) => {
          const badgeStyle =
            hs.severity === 'high'
              ? 'bg-rose-100 text-rose-700'
              : hs.severity === 'medium'
              ? 'bg-amber-100 text-amber-800'
              : 'bg-sky-100 text-sky-700';

          return (
            <div
              key={hs.id}
              className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h5 className="text-sm font-bold text-slate-900">{hs.location}</h5>
                  <p className="text-xs text-slate-600">{hs.cause}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badgeStyle}`}>
                  <Users className="mr-1 inline h-3 w-3" />
                  {hs.strandedUsers} Nutzer
                </span>
              </div>

              <div className="mt-2.5 rounded-xl bg-slate-50 p-2.5 text-xs text-slate-800">
                <span className="font-semibold text-slate-900">Flotten-Empfehlung: </span>
                {hs.recommendation}
              </div>

              <div className="mt-2 flex items-center justify-between text-xs font-semibold text-emerald-700">
                <span className="flex items-center gap-1">
                  <TrendingUp className="h-3.5 w-3.5" />
                  {hs.partnerRevenueEst}
                </span>
                <span className="flex items-center gap-0.5 text-slate-400">
                  API-Push aktiv <ArrowUpRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
