import { AlertTriangle, Eye, User, UserCheck, Volume2, VolumeX } from 'lucide-react';

const BTN_BASE =
  'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition';
const BTN_ON = 'border-[#042449] bg-[#042449] text-white';
const BTN_OFF = 'border-[#d7e2ee] bg-white text-[#042449] hover:bg-[#f4f7fa]';

export default function AppHeader({
  isSpeaking,
  onSpeak,
  easyMode,
  onToggleEasyMode,
  showTestButton,
  testActive,
  onToggleTest,
  authUser,
  displayName,
  onOpenAccount,
}) {
  return (
    <header className="z-[500] shrink-0 border-b border-[#d7e2ee] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
        <div className="flex items-center gap-3">
          <img src="/klappt-icon.svg" alt="KLappt Logo" className="h-12 w-12 shrink-0 object-contain" />
          <span className="h-8 w-px bg-[#d7e2ee]" aria-hidden="true" />
          <img
            src="/klappt-header.svg"
            alt="KLappt – Ko-Mobilität Kaiserslautern"
            className="h-12 w-auto object-contain sm:h-14"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onSpeak}
            aria-pressed={isSpeaking}
            className={`${BTN_BASE} ${isSpeaking ? BTN_ON : BTN_OFF}`}
          >
            {isSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span>{isSpeaking ? 'Stopp' : 'Vorlesen'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleEasyMode}
            aria-pressed={easyMode}
            className={`${BTN_BASE} ${easyMode ? BTN_ON : BTN_OFF}`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Große Schrift</span>
          </button>

          {showTestButton && (
            <button
              type="button"
              onClick={onToggleTest}
              className={`${BTN_BASE} ${
                testActive
                  ? 'border-[#d81920] bg-[#d81920] text-white hover:bg-[#b8141a]'
                  : BTN_OFF
              }`}
              title="Simulierte Zugverspätung bei Kaiserslautern erzeugen oder beenden (Demo)"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{testActive ? 'Test beenden' : 'Test-Störung'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAccount}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
              authUser
                ? 'border-[#042449] bg-[#042449] text-white hover:bg-[#0a366b]'
                : 'border-[#042449] bg-white text-[#042449] hover:bg-[#eef3f8]'
            }`}
            title={authUser ? 'Mein Konto & gespeicherte Orte' : 'Anmelden oder Registrieren'}
          >
            {authUser ? (
              <>
                <UserCheck className="h-3.5 w-3.5" />
                <span className="max-w-[110px] truncate">
                  {displayName || authUser.email?.split('@')[0] || 'Konto'}
                </span>
              </>
            ) : (
              <>
                <User className="h-3.5 w-3.5" />
                <span>Anmelden</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
