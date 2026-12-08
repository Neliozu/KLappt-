import { describe, expect, it } from 'vitest';
import { getBookingOptions } from '../src/lib/providerLinks.js';

describe('getBookingOptions', () => {
  it('verlinkt VRN und DB für Bus + Zug', () => {
    const { links } = getBookingOptions({
      steps: [{ mode: 'bus' }, { mode: 'train' }],
    });
    expect(links.map((l) => l.id)).toEqual(['vrn', 'db']);
  });

  it('kein Ticket-Link, wenn das Deutschlandticket reicht', () => {
    const { links, notes } = getBookingOptions(
      { steps: [{ mode: 'bus' }], dticketCovered: true },
      { hasDeutschlandticket: true }
    );
    expect(links).toHaveLength(0);
    expect(notes[0]).toMatch(/Deutschlandticket/);
  });

  it('Fernverkehr braucht trotz D-Ticket ein Ticket', () => {
    const { links, notes } = getBookingOptions(
      { steps: [{ mode: 'train' }], dticketCovered: false },
      { hasDeutschlandticket: true }
    );
    expect(links.map((l) => l.id)).toContain('vrn');
    expect(notes.join(' ')).toMatch(/Fernverkehr/);
  });

  it('nutzt vorhandene Deeplinks und entfernt Duplikate', () => {
    const { links } = getBookingOptions({
      deeplinkUrl: 'https://m.uber.com/ul/?x=1',
      deeplinkLabel: 'In Uber öffnen',
      steps: [{ mode: 'scooter', provider: 'Dott' }, { mode: 'scooter', provider: 'Dott' }],
    });
    expect(links.map((l) => l.id)).toEqual(['deeplink', 'dott']);
  });
});
