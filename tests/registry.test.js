import { describe, expect, it } from 'vitest';
import {
  applyTimeWindowLabel,
  buildMultimodalComplements,
  finalizeTripRoutes,
  mergeTransitJourneys,
} from '../server/providers/registry.js';
import { estimateTransitFareEur } from '../server/providers/fareEstimator.js';

const T0 = Date.parse('2026-12-08T12:00:00+01:00');

function journey(id, name, departureTs, extra = {}) {
  return { id, name, departureTs, durationMin: 20, steps: [], ...extra };
}

describe('mergeTransitJourneys', () => {
  it('entfernt dieselbe Fahrt aus VRN und Transitous', () => {
    const vrn = [journey('v1', 'Bus 105', T0)];
    const transitous = [journey('t1', 'SWK Linie 105', T0 + 60_000)];
    const merged = mergeTransitJourneys(vrn, transitous);
    expect(merged.map((j) => j.id)).toEqual(['v1']);
  });

  it('behält verschiedene Linien und weit auseinanderliegende Abfahrten', () => {
    const vrn = [journey('v1', 'Bus 105', T0)];
    const transitous = [
      journey('t1', 'Bus 106', T0),
      journey('t2', 'Bus 105', T0 + 30 * 60_000),
    ];
    expect(mergeTransitJourneys(vrn, transitous)).toHaveLength(3);
  });

  it('bevorzugt VRN (kommt zuerst)', () => {
    const merged = mergeTransitJourneys([journey('v', 'RE 1', T0)], [journey('t', 'RE 1', T0)]);
    expect(merged[0].id).toBe('v');
  });
});

describe('finalizeTripRoutes', () => {
  const walk = (min) => ({ mode: 'walk', durationMin: min });

  it('filtert ÖPNV mit zu langen Fußwegen, behält aber mindestens die besten', () => {
    const transit = [
      journey('a', 'Bus 1', T0, { steps: [walk(2)] }),
      journey('b', 'Bus 2', T0 + 1, { steps: [walk(30)] }),
    ];
    const routes = finalizeTripRoutes({ transitJourneys: transit }, 350, 'now', '');
    // Weniger als 3 passen ins Limit → beste Verbindungen trotzdem behalten
    expect(routes.map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('sortiert nach Abfahrtszeit, dann nach Dauer', () => {
    const transit = [
      journey('spät', 'Bus 1', T0 + 600_000),
      journey('früh-lang', 'Bus 2', T0, { durationMin: 30 }),
      journey('früh-kurz', 'Bus 3', T0, { durationMin: 10 }),
    ];
    const ids = finalizeTripRoutes({ transitJourneys: transit }, 350, 'now', '').map((r) => r.id);
    expect(ids).toEqual(['früh-kurz', 'früh-lang', 'spät']);
  });
});

describe('applyTimeWindowLabel', () => {
  it('lässt ÖPNV-Routen unverändert', () => {
    const r = { isPublicTransit: true, departure: '12:00 → 12:20', durationMin: 20 };
    expect(applyTimeWindowLabel([r], 'dep', '2026-12-08T12:00')[0]).toBe(r);
  });

  it('rechnet bei Ankunftszeit rückwärts', () => {
    const [r] = applyTimeWindowLabel([{ durationMin: 15 }], 'arr', '2026-12-08T09:00');
    expect(r.departure).toBe('Spätestens 08:45 los → 09:00');
  });

  it('funktioniert über Mitternacht', () => {
    const [r] = applyTimeWindowLabel([{ durationMin: 30 }], 'dep', '2026-12-08T23:50');
    expect(r.departure).toBe('23:50 → 00:20');
  });
});

describe('buildMultimodalComplements', () => {
  const from = { shortName: 'A', coords: [49.44, 7.77] };
  const to = { shortName: 'B', coords: [49.42, 7.75] };

  it('erfindet keine Mitfahrer oder Betroffenen-Zahlen', () => {
    const { disruption } = buildMultimodalComplements(from, to, [], null, null, new Set());
    expect(disruption.affectedUsersCount).toBeUndefined();
    expect(disruption.alternatives.some((a) => a.type === 'shared-ride')).toBe(false);
    expect(disruption.isScenario).toBe(true);
  });

  it('lässt Uber weg, wenn ausgeschlossen', () => {
    const { disruption } = buildMultimodalComplements(from, to, [], null, null, new Set(['uber']));
    expect(disruption.alternatives.some((a) => a.type === 'uber')).toBe(false);
  });
});

describe('estimateTransitFareEur', () => {
  it('steigt mit der Entfernung', () => {
    expect(estimateTransitFareEur(1)).toBeLessThan(estimateTransitFareEur(15));
    expect(estimateTransitFareEur(15)).toBeLessThan(estimateTransitFareEur(50));
  });

  it('Fernverkehr ist teurer als Nahverkehr', () => {
    expect(estimateTransitFareEur(80, true)).toBeGreaterThan(estimateTransitFareEur(80));
  });
});
