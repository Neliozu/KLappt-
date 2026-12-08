# KLappt – Ko-Mobilität Kaiserslautern

PWA für multimodale Mobilität in Kaiserslautern (Bus, Bahn, Leihrad, E-Scooter, Carsharing, Uber),
entstanden beim 42-Hackathon KL. Live: https://ko-mobilitaet-kl.pages.dev

## Schnellstart

```bash
npm install
npm run dev      # http://localhost:5173 – inkl. /api über das Vite-Plugin
```

| Befehl          | Was passiert                                             |
| --------------- | -------------------------------------------------------- |
| `npm run lint`  | ESLint (findet ungenutzten Code, Hook-Fehler usw.)       |
| `npm run test`  | Vitest-Tests in `tests/`                                 |
| `npm run build` | Produktions-Build nach `dist/`                           |
| `npm run check` | Lint + Tests + Build – vor jedem Deploy                  |
| `npm run deploy`| `check` und danach Deploy auf Cloudflare Pages           |

Deploy **ohne** `--branch main`, sonst gibt es nur eine Preview-URL.

## Aufbau

```
server/
  apiHandler.js      ← die EINZIGE API-Logik (/api/stops, /api/trips, …)
  apiPlugin.js       ← dünner Adapter für `npm run dev`
  config.js          ← User-Agent / Kontakt für externe Dienste
  geo.js             ← Koordinaten-Helfer
  providers/         ← VRN, Transitous, GBFS, Uber/OSRM, Tarifschätzung
functions/api/[[path]].js ← dünner Adapter für Cloudflare Pages (Produktion)
src/
  App.jsx            ← Seitenlayout & Zustand der Routensuche
  hooks/             ← useUserAccount (Supabase-Konto & Sync), usePersistentState
  components/        ← UI-Bausteine (RouteCard, TripDetailsModal, …)
  lib/               ← Formatierung, Konstanten, Anbieter-Links, Supabase (lazy)
tests/               ← Vitest
docs/                ← Vorschläge, die DB-Zugriff brauchen
```

**Regel:** API-Änderungen nur in `server/apiHandler.js` bzw. `server/providers/`. Die beiden Adapter
müssen nicht mehr synchron gehalten werden.

## Wichtige Hinweise

- **KLappt verkauft keine Tickets.** „Details & Tickets“ leitet zu VRN, DB, nextbike, Dott,
  stadtmobil bzw. Uber weiter. Alle Preise sind Schätzungen und werden als „ca.“ angezeigt.
- **Externe Gratis-Dienste** (Nominatim, FOSSGIS-/OSRM-Routing, Transitous) haben Fair-Use-Regeln.
  Trag in `server/config.js` eine Kontakt-E-Mail ein. Bei echtem Traffic brauchst du eigene
  bzw. bezahlte Instanzen.
- **Supabase-Schema** liegt noch nicht im Repo → siehe `docs/supabase-vorschlag.sql` (Schritt 0).
- Der „Test-Störung“-Button erscheint nur lokal (`npm run dev`) oder mit `?demo=1` in der URL.
