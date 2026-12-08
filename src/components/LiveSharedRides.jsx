import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, Plus, Trash2, Users } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { readLegacyString, readStorage, writeStorage } from '../lib/storage';


function buildUberUrl(ride) {
  if (!ride.from_lat || !ride.from_lng || !ride.to_lat || !ride.to_lng) return null;
  const params = new URLSearchParams({
    action: 'setPickup',
    'pickup[latitude]': String(ride.from_lat),
    'pickup[longitude]': String(ride.from_lng),
    'pickup[nickname]': ride.from_name,
    'dropoff[latitude]': String(ride.to_lat),
    'dropoff[longitude]': String(ride.to_lng),
    'dropoff[nickname]': ride.to_name,
  });
  return `https://m.uber.com/ul/?${params.toString()}`;
}

export default function LiveSharedRides({
  fromStop,
  toStop,
  estimatedTotalPrice = 12.0,
  lineNote = '',
  defaultDisplayName = '',
  authUser = null,
  onActivate,
}) {
  const [rides, setRides] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [displayName, setDisplayName] = useState(
    () => defaultDisplayName || readLegacyString('kl_display_name', '')
  );

  // Konto-Sync aktivieren, sobald Fahrgemeinschaften genutzt werden (Supabase ist ohnehin geladen)
  useEffect(() => {
    onActivate?.();
  }, [onActivate]);

  useEffect(() => {
    if (defaultDisplayName) {
      setDisplayName(defaultDisplayName);
    }
  }, [defaultDisplayName]);
  const [meetingPoint, setMeetingPoint] = useState('');
  const [seatsTotal, setSeatsTotal] = useState(4);
  const [submitting, setSubmitting] = useState(false);
  const [joiningId, setJoiningId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [joinedIds, setJoinedIds] = useState(() => readStorage('kl_joined_rides', []));
  const [ownTokens, setOwnTokens] = useState(() => readStorage('kl_ride_tokens', {}));

  const loadRides = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('shared_rides')
      .select('*')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(20);

    if (err) {
      setError('Live-Gruppen konnten nicht geladen werden.');
    } else {
      setError('');
      setRides(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let reloadTimer = null;
    loadRides();

    const channel = supabase
      .channel('shared-rides-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shared_rides' },
        () => {
          // Mehrere Änderungen kurz hintereinander → nur einmal neu laden
          clearTimeout(reloadTimer);
          reloadTimer = setTimeout(loadRides, 400);
        }
      )
      .subscribe();

    return () => {
      clearTimeout(reloadTimer);
      supabase.removeChannel(channel);
    };
  }, [loadRides]);

  const rememberName = (name) => {
    setDisplayName(name);
    try {
      localStorage.setItem('kl_display_name', name);
    } catch {
      // Name gilt dann nur für diese Sitzung
    }
  };

  const markJoined = (rideId) => {
    const next = [...new Set([...joinedIds, rideId])];
    setJoinedIds(next);
    writeStorage('kl_joined_rides', next);
  };

  const handleCreateRide = async (e) => {
    e.preventDefault();
    const cleanName = displayName.trim();
    if (!cleanName || !fromStop || !toStop) return;

    setSubmitting(true);
    setError('');
    try {
      const { data: createdRows, error: rpcErr } = await supabase.rpc('create_shared_ride', {
        p_from_name: fromStop.shortName || fromStop.name,
        p_to_name: toStop.shortName || toStop.name,
        p_from_lat: fromStop.coords?.[0] ?? null,
        p_from_lng: fromStop.coords?.[1] ?? null,
        p_to_lat: toStop.coords?.[0] ?? null,
        p_to_lng: toStop.coords?.[1] ?? null,
        p_host_name: cleanName,
        p_line_note: lineNote || 'ÖPNV ausgefallen / verspätet',
        p_meeting_point:
          meetingPoint.trim() || `${fromStop.shortName || fromStop.name} · Haupteingang / Taxistand`,
        p_total_price_eur: Number(estimatedTotalPrice.toFixed(2)),
        p_seats_total: seatsTotal,
      });

      if (rpcErr) throw rpcErr;
      const created = Array.isArray(createdRows) ? createdRows[0] : createdRows;
      if (created?.ride_id && created?.delete_token) {
        markJoined(created.ride_id);
        const nextTokens = { ...ownTokens, [created.ride_id]: created.delete_token };
        setOwnTokens(nextTokens);
        writeStorage('kl_ride_tokens', nextTokens);
      }
      setShowForm(false);
      setMeetingPoint('');
      await loadRides();
    } catch (err) {
      setError(`Konnte Gruppe nicht erstellen: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRide = async (ride) => {
    const rideId = ride.id;
    const token = ownTokens[rideId] || null;
    const isAccountOwner = Boolean(authUser?.id && ride.creator_user_id === authUser.id);
    if (!token && !isAccountOwner) return;
    setDeletingId(rideId);
    setError('');
    try {
      const { data: ok, error: delErr } = await supabase.rpc('delete_own_shared_ride', {
        p_ride_id: rideId,
        p_token: token,
      });
      if (delErr) throw delErr;
      if (ok) {
        if (ownTokens[rideId]) {
          const nextTokens = { ...ownTokens };
          delete nextTokens[rideId];
          setOwnTokens(nextTokens);
          writeStorage('kl_ride_tokens', nextTokens);
        }
        await loadRides();
      }
    } catch (err) {
      setError(`Löschen fehlgeschlagen: ${err.message}`);
    } finally {
      setDeletingId(null);
    }
  };

  const handleJoinRide = async (ride) => {
    let name = displayName.trim();
    if (!name) {
      const entered = window.prompt('Dein Vorname für die Fahrgemeinschaft:');
      if (!entered || !entered.trim()) return;
      name = entered.trim();
      rememberName(name);
    }

    if (ride.seats_taken >= ride.seats_total) return;

    setJoiningId(ride.id);
    setError('');
    try {
      // Bevorzugt: atomarer Beitritt in der Datenbank (siehe docs/supabase-vorschlag.sql).
      // Verhindert, dass sich zwei gleichzeitige Beitritte gegenseitig überschreiben.
      const { error: rpcErr } = await supabase.rpc('join_shared_ride', {
        p_ride_id: ride.id,
        p_name: name,
      });

      if (rpcErr && rpcErr.code === 'PGRST202') {
        // Funktion existiert (noch) nicht → alter Weg als Übergangslösung
        const existing = Array.isArray(ride.participants) ? ride.participants : [];
        const nextTaken = Math.min(ride.seats_total, ride.seats_taken + 1);
        const { data: updated, error: updErr } = await supabase
          .from('shared_rides')
          .update({
            seats_taken: nextTaken,
            participants: [...existing, name],
            status: nextTaken >= ride.seats_total ? 'full' : 'open',
          })
          .eq('id', ride.id)
          .eq('seats_taken', ride.seats_taken) // nur, wenn sich inzwischen niemand eingetragen hat
          .select('id');
        if (updErr) throw updErr;
        if (!updated?.length) {
          throw new Error('Die Gruppe hat sich gerade geändert – bitte noch einmal versuchen.');
        }
      } else if (rpcErr) {
        throw rpcErr;
      }
      markJoined(ride.id);
      await loadRides();
    } catch (err) {
      setError(`Beitritt fehlgeschlagen: ${err.message}`);
    } finally {
      setJoiningId(null);
    }
  };

  return (
    <div className="border-b border-neutral-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
        <div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-700">
              Live-Fahrgemeinschaften in KL
            </h3>
          </div>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Echtzeit über alle Geräte – teile ein Taxi oder Uber mit anderen Betroffenen.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          disabled={!fromStop || !toStop}
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#042449] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#0a366b] disabled:opacity-40"
          title={!fromStop || !toStop ? 'Zuerst oben Start & Ziel eingeben' : 'Neue Gruppe starten'}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Fahrt teilen</span>
        </button>
      </div>

      {/* Create New Live Shared Ride Form */}
      {showForm && fromStop && toStop && (
        <form
          onSubmit={handleCreateRide}
          className="space-y-2.5 border-b border-neutral-200 bg-neutral-50 px-4 py-3.5"
        >
          <div className="text-xs font-semibold text-neutral-800">
            Neue Gruppe: {fromStop.shortName || fromStop.name} → {toStop.shortName || toStop.name}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              required
              maxLength={40}
              value={displayName}
              onChange={(e) => rememberName(e.target.value)}
              placeholder="Dein Vorname (z. B. Colin)"
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900"
            />
            <input
              type="text"
              maxLength={80}
              value={meetingPoint}
              onChange={(e) => setMeetingPoint(e.target.value)}
              placeholder={`Treffpunkt (z. B. ${fromStop.shortName || 'Taxistand'})`}
              className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-neutral-600">
              <span>Plätze:</span>
              {[3, 4, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSeatsTotal(n)}
                  className={`tabular rounded px-2 py-0.5 text-xs font-medium ${
                    seatsTotal === n
                      ? 'bg-neutral-900 text-white'
                      : 'border border-neutral-200 bg-white text-neutral-600'
                  }`}
                >
                  {n}
                </button>
              ))}
              <span className="tabular ml-1 text-[11px] text-neutral-500">
                (ca. {(estimatedTotalPrice / seatsTotal).toFixed(2).replace('.', ',')} € bei voll)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1 rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>Live stellen</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {error && (
        <div className="mx-4 my-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-neutral-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Lade Live-Gruppen…</span>
        </div>
      ) : rides.length === 0 ? (
        <div className="px-4 py-5 text-center text-xs text-neutral-500">
          Aktuell noch keine aktive Fahrgemeinschaft.{' '}
          {fromStop && toStop
            ? 'Klicke oben auf „Fahrt teilen“, um die erste Gruppe live zu starten.'
            : 'Gib oben Start & Ziel ein, um eine Gruppe zu starten.'}
        </div>
      ) : (
        <div className="divide-y divide-neutral-100">
          {rides.map((ride) => {
            const perPerson = Number(ride.total_price_eur) / Math.max(1, ride.seats_taken);
            const nextPerPerson =
              Number(ride.total_price_eur) / Math.min(ride.seats_total, ride.seats_taken + 1);
            const isFull = ride.seats_taken >= ride.seats_total || ride.status === 'full';
            const isOwner = Boolean(
              ownTokens[ride.id] || (authUser?.id && ride.creator_user_id === authUser.id)
            );
            const alreadyJoined = isOwner || joinedIds.includes(ride.id);
            const uberUrl = buildUberUrl(ride);
            const names = Array.isArray(ride.participants) ? ride.participants : [ride.host_name];

            return (
              <div key={ride.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-neutral-900">
                      <span>
                        {ride.from_name} → {ride.to_name}
                      </span>
                      {isOwner && (
                        <span className="rounded bg-[#eef3f8] px-1.5 py-0.5 text-[10px] font-semibold text-[#042449]">
                          Deine Gruppe
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-neutral-600">{ride.meeting_point}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                      <span className="inline-flex items-center gap-1 font-medium text-neutral-700">
                        <Users className="h-3 w-3" />
                        {ride.seats_taken}/{ride.seats_total} Plätze
                      </span>
                      <span>· Dabei: {names.join(', ')}</span>
                    </div>
                  </div>

                  <div className="tabular shrink-0 text-right">
                    <div className="text-sm font-semibold text-neutral-900">
                      ca. {perPerson.toFixed(2).replace('.', ',')} € p. P.
                    </div>
                    {!isFull && !alreadyJoined && (
                      <div className="text-[11px] text-emerald-700">
                        mit dir: ca. {nextPerPerson.toFixed(2).replace('.', ',')} €
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-neutral-400">
                    {ride.line_note || ride.provider}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRide(ride)}
                        disabled={deletingId === ride.id}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-[#d81920] transition hover:bg-red-50 disabled:opacity-50"
                        title="Eigene Anzeige löschen"
                      >
                        {deletingId === ride.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        <span>Löschen</span>
                      </button>
                    )}
                    {uberUrl && (
                      <a
                        href={uberUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                      >
                        <span>Uber</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {alreadyJoined ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                        <Check className="h-3 w-3" />
                        Dabei
                      </span>
                    ) : isFull ? (
                      <span className="rounded-md bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-500">
                        Voll
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleJoinRide(ride)}
                        disabled={joiningId === ride.id}
                        className="inline-flex items-center gap-1 rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
                      >
                        {joiningId === ride.id && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>Beitreten</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
