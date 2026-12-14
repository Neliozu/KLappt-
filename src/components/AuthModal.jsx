import { useEffect, useState } from 'react';
import {
  Briefcase,
  Check,
  Home,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  Plus,
  Star,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import StopSearchInput from './StopSearchInput';

function translateAuthError(message = '') {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'E-Mail oder Passwort ist nicht korrekt.';
  if (m.includes('email not confirmed'))
    return 'Bitte bestätige zuerst deine E-Mail-Adresse über den Bestätigungslink.';
  if (m.includes('user already registered'))
    return 'Diese E-Mail-Adresse ist bereits registriert. Bitte melde dich an.';
  if (m.includes('password should be at least'))
    return 'Das Passwort muss mindestens 6 Zeichen lang sein.';
  if (m.includes('same password') || m.includes('different from the old password'))
    return 'Das neue Passwort muss sich vom bisherigen unterscheiden.';
  if (m.includes('unable to validate email'))
    return 'Bitte gib eine gültige E-Mail-Adresse ein.';
  if (m.includes('rate limit') || m.includes('too many requests'))
    return 'Zu viele Versuche. Bitte warte einen kurzen Moment.';
  return message || 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.';
}

const PLACE_KINDS = [
  { id: 'home', label: 'Zuhause', icon: Home },
  { id: 'work', label: 'Uni / Arbeit', icon: Briefcase },
  { id: 'custom', label: 'Eigener Ort', icon: Star },
];

export default function AuthModal({
  open,
  onClose,
  user,
  recoveryMode = false,
  onClearRecovery,
  displayName,
  onUpdateDisplayName,
  savedPlaces = [],
  onAddSavedPlace,
  onDeleteSavedPlace,
  onSelectSavedPlace,
  biasCoords = null,
}) {
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'reset'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showStorageInfo, setShowStorageInfo] = useState(false);

  // Account management state
  const [editName, setEditName] = useState(displayName || '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);

  // Password change / recovery state
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState('');
  const [passwordErr, setPasswordErr] = useState('');

  // Add saved place state
  const [addingPlace, setAddingPlace] = useState(false);
  const [placeKind, setPlaceKind] = useState('home');
  const [placeLabel, setPlaceLabel] = useState('Zuhause');
  const [placeStop, setPlaceStop] = useState(null);
  const [savingPlace, setSavingPlace] = useState(false);

  useEffect(() => {
    setEditName(displayName || '');
  }, [displayName, open]);

  useEffect(() => {
    if (open) {
      setError('');
      setInfo('');
      setNeedsConfirmation(false);
      setNameSaved(false);
      setPasswordErr('');
      setPasswordMsg('');
      setNewPassword('');
      setConfirmPassword('');
      if (recoveryMode) {
        setShowChangePassword(true);
      }
    }
  }, [open, recoveryMode]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setInfo('');
    if (nextMode === 'reset') setNeedsConfirmation(false);
  };

  if (!open) return null;

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      if (mode === 'reset') {
        const redirectTo =
          typeof window !== 'undefined' ? `${window.location.origin}/` : undefined;
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo,
        });
        if (resetErr) throw resetErr;
        setInfo(
          'Falls ein Konto mit dieser E-Mail existiert, wurde ein Link zum Zurücksetzen des Passworts gesendet.'
        );
        setMode('login');
      } else if (mode === 'login') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
        setNeedsConfirmation(false);
        setPassword('');
        onClose();
      } else {
        const cleanName = regName.trim();
        const emailRedirectTo =
          typeof window !== 'undefined' ? `${window.location.origin}/` : undefined;
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo,
            data: cleanName ? { display_name: cleanName } : undefined,
          },
        });
        if (signUpErr) throw signUpErr;

        if (data?.session) {
          setNeedsConfirmation(false);
          setPassword('');
          onClose();
        } else {
          setNeedsConfirmation(true);
          setInfo(
            'Konto erstellt! Bitte prüfe dein Postfach (auch Spam) und klicke auf den Bestätigungslink, um dich anzumelden.'
          );
          setMode('login');
          setPassword('');
        }
      }
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('email not confirmed')) {
        setNeedsConfirmation(true);
      }
      setError(translateAuthError(err?.message));
    } finally {
      setLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Bitte gib zuerst deine E-Mail-Adresse ein.');
      return;
    }
    setError('');
    setInfo('');
    setResending(true);
    try {
      const emailRedirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/` : undefined;
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: trimmedEmail,
        options: { emailRedirectTo },
      });
      if (resendErr) throw resendErr;
      setInfo('Bestätigungsmail wurde erneut gesendet. Bitte prüfe dein Postfach.');
    } catch (err) {
      setError(translateAuthError(err?.message));
    } finally {
      setResending(false);
    }
  };

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setPasswordErr('');
    setPasswordMsg('');
    if (newPassword.length < 6) {
      setPasswordErr('Das neue Passwort muss mindestens 6 Zeichen lang sein.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordErr('Die beiden Passwörter stimmen nicht überein.');
      return;
    }

    setSavingPassword(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password: newPassword });
      if (updErr) throw updErr;
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg('Passwort wurde erfolgreich aktualisiert.');
      onClearRecovery?.();
      setTimeout(() => {
        setShowChangePassword(false);
        setPasswordMsg('');
      }, 1800);
    } catch (err) {
      setPasswordErr(translateAuthError(err?.message));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSignOut = async () => {
    setLoading(true);
    try {
      await supabase.auth.signOut();
      onClearRecovery?.();
      onClose();
    } finally {
      setLoading(false);
    }
  };

  const handleSaveName = async (e) => {
    e.preventDefault();
    setSavingName(true);
    setNameSaved(false);
    try {
      await onUpdateDisplayName?.(editName.trim());
      setNameSaved(true);
      setTimeout(() => setNameSaved(false), 2000);
    } finally {
      setSavingName(false);
    }
  };

  const handleCreatePlace = async (e) => {
    e.preventDefault();
    if (!placeStop) return;
    setSavingPlace(true);
    try {
      await onAddSavedPlace?.({
        label: placeLabel.trim() || placeStop.shortName || placeStop.name,
        kind: placeKind,
        stop: placeStop,
      });
      setPlaceStop(null);
      setAddingPlace(false);
    } finally {
      setSavingPlace(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-xl border border-[#d7e2ee] bg-white shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#d7e2ee] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#042449] text-white">
              {recoveryMode ? <KeyRound className="h-4 w-4" /> : <User className="h-4 w-4" />}
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#042449]">
                {recoveryMode
                  ? 'Neues Passwort festlegen'
                  : user
                  ? 'Mein KLappt-Konto'
                  : mode === 'reset'
                  ? 'Passwort zurücksetzen'
                  : mode === 'login'
                  ? 'Anmelden'
                  : 'Konto erstellen'}
              </h3>
              <p className="text-[11px] text-[#6989ab]">
                {user
                  ? user.email
                  : mode === 'reset'
                  ? 'Wir senden dir einen sicheren Link per E-Mail'
                  : 'Einstellungen, Favoriten, Tickets & Verlauf synchronisieren'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Schließen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Logged Out: Login / Register / Password Reset Form */}
        {!user ? (
          <div className="p-5">
            {mode !== 'reset' && (
              <div className="mb-4 grid grid-cols-2 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] p-1">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition ${
                    mode === 'login'
                      ? 'bg-[#042449] text-white shadow-sm'
                      : 'text-[#6989ab] hover:text-[#042449]'
                  }`}
                >
                  Anmelden
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition ${
                    mode === 'register'
                      ? 'bg-[#042449] text-white shadow-sm'
                      : 'text-[#6989ab] hover:text-[#042449]'
                  }`}
                >
                  Registrieren
                </button>
              </div>
            )}

            {error && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {error}
              </div>
            )}
            {info && (
              <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {info}
              </div>
            )}
            {needsConfirmation && mode === 'login' && (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] px-3 py-2 text-xs text-[#042449]">
                <span>Keine Mail erhalten?</span>
                <button
                  type="button"
                  disabled={resending}
                  onClick={handleResendConfirmation}
                  className="font-semibold text-[#042449] underline hover:text-[#0a366b] disabled:opacity-50"
                >
                  {resending ? 'Wird gesendet…' : 'Bestätigungsmail erneut senden'}
                </button>
              </div>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {mode === 'register' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#042449]">
                    Vorname / Anzeigename (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="z. B. Colin"
                    className="w-full rounded-lg border border-[#d7e2ee] bg-white px-3 py-2 text-sm text-[#042449] outline-none focus:border-[#042449]"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-[#042449]">
                  E-Mail-Adresse
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@beispiel.de"
                  className="w-full rounded-lg border border-[#d7e2ee] bg-white px-3 py-2 text-sm text-[#042449] outline-none focus:border-[#042449]"
                />
              </div>

              {mode !== 'reset' && (
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block text-xs font-medium text-[#042449]">Passwort</label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('reset')}
                        className="text-[11px] font-medium text-[#6989ab] hover:text-[#042449] hover:underline"
                      >
                        Passwort vergessen?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mindestens 6 Zeichen"
                    className="w-full rounded-lg border border-[#d7e2ee] bg-white px-3 py-2 text-sm text-[#042449] outline-none focus:border-[#042449]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#042449] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0a366b] disabled:opacity-50"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {mode === 'reset'
                    ? 'Reset-Link anfordern'
                    : mode === 'login'
                    ? 'Anmelden'
                    : 'Kostenlos registrieren'}
                </span>
              </button>

              {mode === 'reset' && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="w-full py-1 text-center text-xs font-medium text-[#6989ab] hover:text-[#042449]"
                >
                  Zurück zur Anmeldung
                </button>
              )}
            </form>

            {mode !== 'reset' && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setShowStorageInfo((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6989ab] transition hover:text-[#042449]"
                >
                  <Info className="h-3.5 w-3.5 shrink-0" />
                  <span>Was wird im Konto gespeichert?</span>
                </button>
                {showStorageInfo && (
                  <div className="mt-2 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] p-3 text-[11px] leading-relaxed text-[#6989ab]">
                    Deutschlandticket, Barrierearm-Modus, Laufbar-Grenze, Verkehrsmittel-Filter,
                    Große Schrift, deine Favoriten-Orte, gebuchte Tickets, letzte Strecken und
                    eigene Fahrgemeinschaften.
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* Logged In: Account Overview, Saved Places & Password Change */
          <div className="space-y-5 p-5">
            {recoveryMode && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                Bitte lege jetzt dein neues Passwort fest, um die Wiederherstellung abzuschließen.
              </div>
            )}

            {/* Display Name */}
            <form onSubmit={handleSaveName} className="space-y-2">
              <label className="block text-xs font-semibold text-[#042449]">
                Anzeigename (auch für Fahrgemeinschaften)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={40}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="z. B. Colin"
                  className="min-w-0 flex-1 rounded-lg border border-[#d7e2ee] bg-white px-3 py-2 text-sm text-[#042449] outline-none focus:border-[#042449]"
                />
                <button
                  type="submit"
                  disabled={savingName}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#042449] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0a366b] disabled:opacity-50"
                >
                  {savingName ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : nameSaved ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : null}
                  <span>{nameSaved ? 'Gespeichert' : 'Speichern'}</span>
                </button>
              </div>
            </form>

            {/* Saved Places */}
            <div className="border-t border-[#d7e2ee] pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-[#042449]">Gespeicherte Orte</h4>
                  <p className="text-[11px] text-[#6989ab]">
                    1-Klick-Schnellauswahl für Start &amp; Ziel
                  </p>
                </div>
                {!addingPlace && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlaceKind('home');
                      setPlaceLabel('Zuhause');
                      setPlaceStop(null);
                      setAddingPlace(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1 text-xs font-medium text-[#042449] hover:bg-[#f4f7fa]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Ort hinzufügen</span>
                  </button>
                )}
              </div>

              {addingPlace && (
                <form
                  onSubmit={handleCreatePlace}
                  className="mt-3 space-y-2.5 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] p-3"
                >
                  <div className="flex flex-wrap gap-1.5">
                    {PLACE_KINDS.map((k) => {
                      const Icon = k.icon;
                      return (
                        <button
                          key={k.id}
                          type="button"
                          onClick={() => {
                            setPlaceKind(k.id);
                            if (k.id !== 'custom') setPlaceLabel(k.label);
                            else setPlaceLabel('');
                          }}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                            placeKind === k.id
                              ? 'bg-[#042449] text-white'
                              : 'border border-[#d7e2ee] bg-white text-[#042449]'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          <span>{k.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <input
                    type="text"
                    required
                    maxLength={30}
                    value={placeLabel}
                    onChange={(e) => setPlaceLabel(e.target.value)}
                    placeholder="Bezeichnung (z. B. Zuhause, RPTU, Gym)"
                    className="w-full rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1.5 text-xs text-[#042449] outline-none focus:border-[#042449]"
                  />

                  <StopSearchInput
                    label="Ort"
                    value={placeStop}
                    onSelect={setPlaceStop}
                    biasCoords={biasCoords}
                    placeholder="Adresse oder Haltestelle suchen…"
                    dotClass="bg-[#042449]"
                  />

                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setAddingPlace(false)}
                      className="rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1.5 text-xs font-medium text-[#6989ab] hover:bg-neutral-50"
                    >
                      Abbrechen
                    </button>
                    <button
                      type="submit"
                      disabled={!placeStop || savingPlace}
                      className="inline-flex items-center gap-1 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0a366b] disabled:opacity-40"
                    >
                      {savingPlace && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>Speichern</span>
                    </button>
                  </div>
                </form>
              )}

              {savedPlaces.length === 0 ? (
                <p className="mt-2.5 rounded-lg border border-dashed border-[#d7e2ee] py-4 text-center text-xs text-[#6989ab]">
                  Noch keine Favoriten gespeichert.
                </p>
              ) : (
                <div className="mt-2.5 divide-y divide-neutral-100 rounded-lg border border-[#d7e2ee]">
                  {savedPlaces.map((place) => {
                    const Icon =
                      place.kind === 'home' ? Home : place.kind === 'work' ? Briefcase : MapPin;
                    return (
                      <div
                        key={place.id}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSavedPlace?.(place);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:opacity-80"
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 text-[#042449]" />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#042449]">
                              {place.label}
                            </div>
                            <div className="truncate text-[11px] text-[#6989ab]">
                              {place.stop_name}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSavedPlace?.(place.id)}
                          className="rounded p-1 text-neutral-400 hover:bg-red-50 hover:text-[#d81920]"
                          title="Favorit löschen"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Password Change Section */}
            <div className="border-t border-[#d7e2ee] pt-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#6989ab]" />
                  <h4 className="text-xs font-semibold text-[#042449]">Passwort &amp; Sicherheit</h4>
                </div>
                {!recoveryMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowChangePassword((v) => !v);
                      setPasswordErr('');
                      setPasswordMsg('');
                    }}
                    className="text-xs font-medium text-[#6989ab] hover:text-[#042449] hover:underline"
                  >
                    {showChangePassword ? 'Abbrechen' : 'Passwort ändern'}
                  </button>
                )}
              </div>

              {showChangePassword && (
                <form
                  onSubmit={handleUpdatePassword}
                  className="mt-2.5 space-y-2 rounded-lg border border-[#d7e2ee] bg-[#f4f7fa] p-3"
                >
                  {passwordErr && (
                    <p className="rounded bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
                      {passwordErr}
                    </p>
                  )}
                  {passwordMsg && (
                    <p className="rounded bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
                      {passwordMsg}
                    </p>
                  )}
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Neues Passwort (mind. 6 Zeichen)"
                    className="w-full rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1.5 text-xs text-[#042449] outline-none focus:border-[#042449]"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Neues Passwort wiederholen"
                    className="w-full rounded-md border border-[#d7e2ee] bg-white px-2.5 py-1.5 text-xs text-[#042449] outline-none focus:border-[#042449]"
                  />
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#042449] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0a366b] disabled:opacity-50"
                  >
                    {savingPassword && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>Neues Passwort speichern</span>
                  </button>
                </form>
              )}
            </div>

            {/* Sync Info & Logout */}
            <div className="flex items-center justify-between gap-2 border-t border-[#d7e2ee] pt-4">
              <span className="text-[11px] text-emerald-700">
                ● Einstellungen, Tickets &amp; Gruppen aktiv synchronisiert
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={loading}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-[#d81920] transition hover:bg-red-50 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Abmelden</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
