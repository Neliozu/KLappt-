/**
 * KLappt verkauft selbst keine Tickets. Stattdessen verlinken wir auf die
 * offiziellen Verkaufs- bzw. Ausleihkanäle der jeweiligen Anbieter.
 */
const LINKS = {
  vrn: {
    id: 'vrn',
    label: 'Ticket beim VRN kaufen',
    url: 'https://www.vrn.de/tickets/ticketkauf/myvrn/index.html',
    note: 'Bus, Straßenbahn & Nahverkehrszüge im VRN-Gebiet (myVRN-App oder online)',
  },
  db: {
    id: 'db',
    label: 'Ticket bei der Deutschen Bahn',
    url: 'https://www.bahn.de/',
    note: 'Für Züge, besonders außerhalb des VRN oder im Fernverkehr',
  },
  nextbike: {
    id: 'nextbike',
    label: 'VRNnextbike ausleihen',
    url: 'https://www.vrnnextbike.de/',
    note: 'Ausleihe über die nextbike-App',
  },
  dott: {
    id: 'dott',
    label: 'Dott E-Scooter',
    url: 'https://ridedott.com/',
    note: 'Ausleihe über die Dott-App',
  },
  stadtmobil: {
    id: 'stadtmobil',
    label: 'stadtmobil Carsharing',
    url: 'https://rhein-neckar.stadtmobil.de/',
    note: 'Buchung nur mit stadtmobil-Kundenkonto',
  },
};

function stepMatches(item, predicate) {
  return (item?.steps || []).some(predicate);
}

function providerText(item) {
  return [
    item?.provider,
    ...(item?.providers || []),
    ...(item?.steps || []).map((s) => s.provider),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * @returns {{ links: Array<{id:string,label:string,url:string,note?:string}>, notes: string[] }}
 */
export function getBookingOptions(item, { hasDeutschlandticket = false } = {}) {
  const links = [];
  const notes = [];
  if (!item) return { links, notes };

  const text = providerText(item);
  const hasTransit = stepMatches(item, (s) => ['bus', 'tram', 'train'].includes(s.mode));
  const hasTrain = stepMatches(item, (s) => s.mode === 'train');

  if (item.deeplinkUrl) {
    links.push({
      id: 'deeplink',
      label: item.deeplinkLabel || 'Beim Anbieter öffnen',
      url: item.deeplinkUrl,
      note: 'Preis und Verfügbarkeit siehst du verbindlich erst beim Anbieter.',
    });
  }

  if (hasTransit) {
    if (hasDeutschlandticket && item.dticketCovered !== false) {
      notes.push('Der Nahverkehrsteil ist mit deinem Deutschlandticket abgedeckt.');
    } else {
      links.push(LINKS.vrn);
      if (hasTrain) links.push(LINKS.db);
    }
    if (item.dticketCovered === false) {
      notes.push('Diese Verbindung enthält Fernverkehr – dafür brauchst du ein eigenes Ticket.');
    }
  }

  if (text.includes('nextbike') || stepMatches(item, (s) => s.mode === 'bike')) links.push(LINKS.nextbike);
  if (text.includes('dott') || stepMatches(item, (s) => s.mode === 'scooter')) links.push(LINKS.dott);
  if (text.includes('stadtmobil')) links.push(LINKS.stadtmobil);

  if (stepMatches(item, (s) => s.mode === 'taxi') || item.type === 'accessible-taxi') {
    notes.push(
      'Taxi bitte direkt bei einem Taxiunternehmen in Kaiserslautern bestellen und ein rollstuhlgerechtes Fahrzeug ausdrücklich anfragen.'
    );
  }

  // Doppelte Links (z. B. gleicher Anbieter in mehreren Abschnitten) entfernen
  const seen = new Set();
  const unique = links.filter((l) => (seen.has(l.url) ? false : seen.add(l.url)));
  return { links: unique, notes };
}
