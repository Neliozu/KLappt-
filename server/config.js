/**
 * Zentrale Einstellungen für alle ausgehenden Anfragen an externe Dienste.
 *
 * Nominatim, OSRM/FOSSGIS und Transitous sind kostenlose Community-Dienste.
 * Ihre Nutzungsregeln verlangen einen User-Agent, der die App eindeutig
 * identifiziert (am besten mit Kontaktmöglichkeit). Trage hier deine
 * Kontakt-E-Mail ein, bevor die App mehr Nutzer bekommt.
 */
export const APP_URL = 'https://ko-mobilitaet-kl.pages.dev';
export const CONTACT = ''; // z. B. 'kontakt@example.com'

export const USER_AGENT = `KLappt/1.0 (+${APP_URL}${CONTACT ? `; ${CONTACT}` : ''})`;

/** Fallback-Mittelpunkt Kaiserslautern */
export const KL_CENTER = [49.4401, 7.7716];
export const KL_HBF_STOP_ID = 'de:07312:9035';
