import { describe, expect, it } from 'vitest';
import {
  clampInt,
  clampString,
  handleApiRequest,
  parseTripParams,
  selectDisruptions,
} from '../server/apiHandler.js';
import { haversineMeters, isValidCoords } from '../server/geo.js';

const call = (path) => handleApiRequest(new URL(path, 'http://localhost'), { logError: () => {} });

describe('Eingabe-Validierung', () => {
  it('clampString kürzt und trimmt', () => {
    expect(clampString('  abc  ')).toBe('abc');
    expect(clampString('x'.repeat(200), 10)).toHaveLength(10);
    expect(clampString(null)).toBe('');
  });

  it('clampInt begrenzt und nutzt Fallback', () => {
    expect(clampInt('5000', 350, 150, 1500)).toBe(1500);
    expect(clampInt('abc', 350, 150, 1500)).toBe(350);
    expect(clampInt(null, 350, 150, 1500)).toBe(350);
    expect(clampInt('', 16, 1, 50)).toBe(16);
  });

  it('isValidCoords lehnt 0/0 und Unsinn ab', () => {
    expect(isValidCoords(49.44, 7.77)).toBe(true);
    expect(isValidCoords(0, 0)).toBe(false);
    expect(isValidCoords(91, 7)).toBe(false);
    expect(isValidCoords(NaN, 7)).toBe(false);
  });

  it('haversineMeters ≈ reale Entfernung', () => {
    // KL Hbf → Uni KL, ca. 1,8 km Luftlinie
    const d = haversineMeters([49.4363, 7.7683], [49.4245, 7.7537]);
    expect(d).toBeGreaterThan(1500);
    expect(d).toBeLessThan(2100);
    expect(haversineMeters(null, [1, 2])).toBeNull();
  });

  it('parseTripParams liest Parameter sicher', () => {
    const p = parseTripParams(
      new URLSearchParams('from=a&to=b&timeMode=evil&exclude=Bus,UBER&maxWalkMeters=10&fromLat=49.4&fromLng=7.7')
    );
    expect(p.timeMode).toBe('now');
    expect([...p.excludedModes]).toEqual(['bus', 'uber']);
    expect(p.maxWalkMeters).toBe(150);
    expect(p.fromCoords).toEqual([49.4, 7.7]);
    expect(p.toCoords).toBeNull();
  });
});

describe('handleApiRequest (ohne Netzwerk)', () => {
  it('listet Anbieter', async () => {
    const res = await call('/api/providers');
    expect(res.status).toBe(200);
    expect(res.payload.providers.map((p) => p.id)).toContain('vrn');
  });

  it('404 für unbekannte Endpunkte', async () => {
    expect((await call('/api/gibtsnicht')).status).toBe(404);
  });

  it('400 ohne Start/Ziel', async () => {
    expect((await call('/api/trips?from=a')).status).toBe(400);
  });

  it('400 bei ungültigen Koordinaten fürs Reverse-Geocoding', async () => {
    expect((await call('/api/reverse-geocode?lat=abc&lng=1')).status).toBe(400);
  });

  it('400 ohne stopId bei Abfahrten', async () => {
    expect((await call('/api/departures')).status).toBe(400);
  });
});

describe('selectDisruptions', () => {
  const dep = (extra) => ({ mode: 'bus', line: '105', destination: 'Uni', plannedTime: '12:00', delayMin: 0, ...extra });

  it('Bus ab 10 Min, Zug ab 20 Min, Ausfälle immer', () => {
    const result = selectDisruptions([], [
      dep({ delayMin: 9 }),
      dep({ line: '106', delayMin: 10 }),
      dep({ mode: 'train', line: 'RE1', delayMin: 19 }),
      dep({ mode: 'train', line: 'RE2', delayMin: 20 }),
      dep({ line: '107', cancelled: true }),
    ]);
    expect(result.map((d) => d.line)).toEqual(['107', 'RE2', '106']);
  });

  it('entfernt Duplikate', () => {
    const d = dep({ delayMin: 15 });
    expect(selectDisruptions([d], [d])).toHaveLength(1);
  });
});
