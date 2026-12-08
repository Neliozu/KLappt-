# KLappt – Projektkontext („Mobility for All“)

Interaktive PWA für multimodale Mobilität in Kaiserslautern (Gewinnerprojekt 42-Hackathon KL, wird jetzt privat weiterentwickelt).

- **Live-URL (Produktion):** https://ko-mobilitaet-kl.pages.dev
- **GitHub-Repo (Privat):** https://github.com/Neliozu/KLappt-
- **Hosting:** Cloudflare Pages + Pages Functions (`functions/api/[[path]].js`)
- **Produktions-Branch:** `master` (Deployment **ohne** `--branch main`!)
- **Supabase-Projekt:** `42-Hackathon: KLappt` (Ref: `dhcbsrirkfcufjwacgvg`)

---

## Tech-Stack & Projektstruktur
- **Frontend:** React 19, Vite 6, Tailwind CSS v4, Leaflet, Lucide Icons, `@supabase/supabase-js`
  - `src/App.jsx` – Haupt-UI (Tabs: Routen, Ausgefallen?, Abfahrten, Tickets; Deutschlandticket-Toggle, Laufbar-Slider, Verkehrsmittel-Ausschluss)
  - `src/components/KLMap.jsx` – OpenStreetMap/Leaflet-Karte mit Routen & Live-Fahrzeugen
  - `src/components/StopSearchInput.jsx` – Haltestellen-/Adresssuche (50-km-Priorisierung via GPS / Cloudflare `request.cf` / KL-Fallback)
  - `src/components/DepartureBoard.jsx` – Live-Abfahrtsmonitor (Alle / Busse / Regionalzüge)
  - `src/components/LiveDisruptionFeed.jsx` – Echter Störungsmonitor (Bus ≥10 Min, Zug ab/an KL Hbf ≥20 Min + „Tests“-Button)
  - `src/components/LiveSharedRides.jsx` – Echtzeit-Fahrgemeinschaften via Supabase Realtime
  - `src/components/TripDetailsModal.jsx` – Verbindungsdetails + Weiterleitung zu echten Anbietern (keine eigene Buchung), „Verbindung merken“
  - `src/hooks/useUserAccount.js` – Supabase-Konto, Profil-Sync, Favoriten, Merkliste, Suchverlauf (Supabase wird lazy geladen)
- **Backend / API-Proxy:**
  - `server/apiHandler.js` – **gemeinsame API-Logik**; `server/apiPlugin.js` (lokal) und `functions/api/[[path]].js` (Cloudflare) sind nur noch dünne Adapter
  - `server/config.js` – User-Agent/Kontakt für Nominatim, OSRM, Transitous
  - `server/providers/vrnProvider.js` – VRN OpenData RapidJSON (`trias.vrn.de/vrn/`, `useRealtime=1`) für Suche, Routen, Abfahrten, Bus-Störungen
  - `server/providers/trainsProvider.js` – Transitous / MOTIS v1 (`api.transitous.org/api/v1`, DELFI + DB-Echtzeit) für Bus, Regionalzüge & Bus+Zug-Ketten sowie KL-Hbf-Störungen
  - `server/providers/gbfsProvider.js` – GBFS 2.3/3.0 mit SWR-Caching: VRNnextbike (`nextbike_vn`), Dott E-Scooter KL, stadtmobil Rhein-Neckar (`api.mobidata-bw.de`) + Intermodal-Ketten-Builder
  - `server/providers/uberProvider.js` – OSRM-Routing + Uber Universal Deeplink (Richtpreis `2,50 € + 1,90 €/km` + ~5 Min Wartezeit)
  - `server/providers/registry.js` – Gemeinsame Provider-Registry, `mergeTransitJourneys` (VRN + Transitous Deduplizierung), `finalizeTripRoutes` (Walk-Limit-Logik, die Bus/Bahn nie wegen Uber ausblendet)

---

## Datenbank (Supabase)
- Tabellen: `public.shared_rides` (Realtime aktiv) + `public.shared_ride_secrets`, sowie Nutzerdaten-Tabellen `public.user_profiles`, `public.user_saved_places`, `public.user_tickets`, `public.user_recent_searches`.
- Sicherheit: RLS auf allen Tabellen aktiv; Nutzerdaten-Tabellen strikt per `TO authenticated` & `(select auth.uid()) = user_id` geschützt (`anon` hat keinen Zugriff); `shared_rides` erlaubt für `anon`/`authenticated` nur noch `SELECT` – Erstellen (`create_shared_ride`), Beitreten (`join_shared_ride`) und Löschen (`delete_own_shared_ride`) laufen 100 % atomar über gehärtete RPCs.

---

## Wichtige Befehle (PowerShell / Windows)
- **Lokal starten:** `npm run dev`
- **Prüfen:** `npm run check` (Lint + Tests + Build)
- **Build:** `npm run build`
- **Live deployen (aus dem Projektordner):**
  ```powershell
  npm run deploy
  ```
  *(Wichtig: Kein `--branch main` anhängen, sonst wird nur eine Preview-URL statt `ko-mobilitaet-kl.pages.dev` aktualisiert!)*

---

## Aktueller Stand & bekannte offene Ideen
- **Erledigt:** Tür-zu-Tür-Routing (VRN + Transitous Bus/Bahn-Merge mit Deduplizierung & einheitlicher Tarifschätzung), intermodale Ketten (Scooter/Rad + ÖPNV), **Barrierearm-Modus** (stufenarme Wege, VRN-Niederflur-/Rollstuhl-Hinweise, Ausschluss von Scooter/Rad), Deutschlandticket-Option (inkl. `0,00 €`-Berechnung, intermodalem Abzug & Sortierung), Live-Störungen, Echtzeit-Fahrgemeinschaften (atomar via RPC, konto- & token-gebunden), Große Schrift & Vorlesen, **Nutzerkonten (Supabase Auth E-Mail/Passwort + Passwort-Reset/Änderung)** mit Sync für Einstellungen, Favoriten-Orte, Tickets & Suchverlauf.
- **Work in Progress / Ideen:**
  - Deutschlandweite / VRN-weite GBFS-Sharing-Feeds statt nur KL-Bounding-Box
  - Pendler-Startbildschirm („Mein Weg“) & Karten-Upgrade (farbige Abschnitte, Klick-Start/Ziel)

## Bekannte offene Punkte (Stand Dez. 2026)
- Externe Gratis-Dienste (Nominatim, OSRM) nur für geringen Traffic geeignet
- Optional: `shared_rides_public`-View ohne `creator_user_id` & gerundete Koordinaten (siehe `docs/supabase-vorschlag.sql`)
