-- =====================================================================
-- VORSCHLAG – NICHT BLIND AUSFÜHREN!
-- Ich (Claude) hatte keinen Zugriff auf dein Supabase-Projekt und kenne
-- das genaue Schema nicht. Die Spaltennamen stammen aus dem App-Code.
-- Prüfe alles im SQL-Editor, am besten erst in einem Test-Branch.
-- =====================================================================

-- 0) ZUERST: Ist-Zustand sichern, damit Schema & Policies versioniert sind
--    (im Projektordner, mit der Supabase CLI):
--      npx supabase login
--      npx supabase link --project-ref dhcbsrirkfcufjwacgvg
--      npx supabase db pull          -- legt supabase/migrations/<zeit>_remote_schema.sql an
--    Danach diesen Ordner mit committen.

-- ---------------------------------------------------------------------
-- 1) Atomarer Beitritt zu einer Fahrgemeinschaft
--    Problem bisher: Die App liest seats_taken/participants, rechnet lokal
--    und schreibt per UPDATE zurück. Zwei gleichzeitige Beitritte
--    überschreiben sich, und jeder anonyme Client darf (je nach Trigger)
--    beliebige Werte in participants schreiben.
--    Die App ruft bereits rpc('join_shared_ride') auf und nutzt den alten
--    Weg nur noch, solange diese Funktion fehlt.
-- ---------------------------------------------------------------------
-- Falls shared_rides.id kein uuid ist (z. B. bigint), den Parametertyp anpassen.
create or replace function public.join_shared_ride(p_ride_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := left(btrim(coalesce(p_name, '')), 40);
begin
  if v_name = '' then
    raise exception 'Name fehlt';
  end if;

  update public.shared_rides
     set seats_taken  = seats_taken + 1,
         participants = coalesce(participants, '[]'::jsonb) || to_jsonb(v_name),
         status       = case when seats_taken + 1 >= seats_total then 'full' else 'open' end
   where id = p_ride_id
     and seats_taken < seats_total
     and expires_at > now();

  if not found then
    raise exception 'Gruppe ist voll oder abgelaufen';
  end if;
end;
$$;

-- ACHTUNG: Falls participants kein jsonb, sondern text[] ist, die Zeile oben
-- ersetzen durch:  participants = array_append(coalesce(participants, '{}'), v_name),

revoke all on function public.join_shared_ride(uuid, text) from public;
grant execute on function public.join_shared_ride(uuid, text) to anon, authenticated;

-- Danach direkte UPDATEs auf shared_rides für anon/authenticated verbieten,
-- damit nur noch die Funktionen schreiben können. Erst die vorhandenen
-- UPDATE-Policies ansehen:
--   select policyname, cmd, roles, qual, with_check from pg_policies where tablename = 'shared_rides';
-- und die UPDATE-Policy für anon/authenticated löschen:
--   drop policy "<name der update-policy>" on public.shared_rides;

-- ---------------------------------------------------------------------
-- 2) Weniger Daten öffentlich lesbar machen
--    Aktuell liefert select * auf shared_rides jedem Besucher auch
--    creator_user_id (verknüpft alle Fahrten eines Kontos) und genaue
--    Koordinaten. Idee: öffentliche View ohne creator_user_id, dafür
--    ein Flag is_mine für den eingeloggten Nutzer.
-- ---------------------------------------------------------------------
-- create or replace view public.shared_rides_public
-- with (security_invoker = true) as
-- select id, created_at, expires_at, from_name, to_name,
--        round(from_lat::numeric, 3) as from_lat, round(from_lng::numeric, 3) as from_lng,
--        round(to_lat::numeric, 3)   as to_lat,   round(to_lng::numeric, 3)   as to_lng,
--        host_name, line_note, meeting_point, total_price_eur,
--        seats_total, seats_taken, participants, status,
--        (creator_user_id is not null and creator_user_id = auth.uid()) as is_mine
--   from public.shared_rides
--  where expires_at > now();
-- Danach in LiveSharedRides.jsx von 'shared_rides' auf 'shared_rides_public'
-- umstellen und ride.is_mine statt creator_user_id nutzen.
-- (Gerundete Koordinaten ≈ 100 m Genauigkeit – reicht für den Uber-Link.)

-- ---------------------------------------------------------------------
-- 3) Rate-Limit prüfen
--    „max. 12 Gruppen pro Minute“ – gilt das GLOBAL? Dann kann ein
--    einzelner Spammer das Feature für alle blockieren. Besser: Limit pro
--    Konto (creator_user_id) bzw. Fahrgemeinschaften nur mit Login erlauben.
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 4) Tabelle user_tickets
--    Enthält jetzt „gemerkte Verbindungen“ statt (vorgetäuschter) Tickets.
--    Die App löscht Einträge jetzt auch – prüfen, dass es eine DELETE-Policy
--    mit (select auth.uid()) = user_id gibt. Optional später umbenennen
--    (z. B. user_saved_trips), dann useUserAccount.js anpassen.
-- ---------------------------------------------------------------------
