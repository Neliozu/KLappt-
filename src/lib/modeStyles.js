/**
 * Einheitliche Farben, Linienarten & Labels für Karte und Routen-Timeline.
 */
export function getModeStyle(mode, provider = '') {
  const p = String(provider || '').toLowerCase();

  switch (mode) {
    case 'walk':
      return {
        key: 'walk',
        label: 'Zu Fuß',
        color: '#475569',
        bgClass: 'bg-slate-100 text-slate-700 border-slate-300',
        dashArray: '3, 8',
        weight: 4,
        lineStyle: 'dotted',
      };
    case 'bus':
      return {
        key: 'bus',
        label: 'Bus',
        color: '#2563eb',
        bgClass: 'bg-blue-50 text-blue-800 border-blue-200',
        dashArray: undefined,
        weight: 5,
        lineStyle: 'solid',
      };
    case 'tram':
      return {
        key: 'tram',
        label: 'Tram',
        color: '#0284c7',
        bgClass: 'bg-sky-50 text-sky-800 border-sky-200',
        dashArray: undefined,
        weight: 5,
        lineStyle: 'solid',
      };
    case 'train':
      return {
        key: 'train',
        label: 'Bahn',
        color: '#d81920',
        bgClass: 'bg-red-50 text-red-800 border-red-200',
        dashArray: undefined,
        weight: 5.5,
        lineStyle: 'solid',
      };
    case 'scooter':
      return {
        key: 'scooter',
        label: 'E-Scooter',
        color: '#6d28d9',
        bgClass: 'bg-violet-50 text-violet-800 border-violet-200',
        dashArray: '10, 6',
        weight: 4.5,
        lineStyle: 'dashed',
      };
    case 'bike':
      return {
        key: 'bike',
        label: 'Leihrad',
        color: '#059669',
        bgClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dashArray: undefined,
        weight: 4.5,
        lineStyle: 'solid',
      };
    case 'car':
      if (p.includes('stadtmobil')) {
        return {
          key: 'carsharing',
          label: 'Carsharing',
          color: '#be185d',
          bgClass: 'bg-pink-50 text-pink-800 border-pink-200',
          dashArray: undefined,
          weight: 5,
          lineStyle: 'solid',
        };
      }
      return {
        key: 'car',
        label: p.includes('uber') ? 'Uber' : 'Auto',
        color: '#0f172a',
        bgClass: 'bg-slate-900 text-white border-slate-900',
        dashArray: undefined,
        weight: 5,
        lineStyle: 'solid',
      };
    case 'taxi':
      return {
        key: 'taxi',
        label: 'Taxi',
        color: '#0284c7',
        bgClass: 'bg-sky-50 text-sky-900 border-sky-200',
        dashArray: undefined,
        weight: 5,
        lineStyle: 'solid',
      };
    case 'shared':
      return {
        key: 'shared',
        label: 'Shared Ride',
        color: '#0369a1',
        bgClass: 'bg-sky-100 text-sky-900 border-sky-300',
        dashArray: undefined,
        weight: 5,
        lineStyle: 'solid',
      };
    case 'wait':
      return {
        key: 'wait',
        label: 'Abholung',
        color: '#64748b',
        bgClass: 'bg-neutral-100 text-neutral-700 border-neutral-200',
        dashArray: undefined,
        weight: 0,
        lineStyle: 'none',
      };
    default:
      return {
        key: 'other',
        label: 'Route',
        color: '#042449',
        bgClass: 'bg-slate-100 text-slate-800 border-slate-200',
        dashArray: undefined,
        weight: 4.5,
        lineStyle: 'solid',
      };
  }
}
