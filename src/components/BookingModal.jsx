import { useEffect, useState } from 'react';
import { Check, Lock, QrCode, X } from 'lucide-react';
import { PAYMENT_METHODS } from '../data/klMobilityData';

export default function BookingModal({ item, scenario, onClose, onConfirmBooking }) {
  const [selectedPayment, setSelectedPayment] = useState('wero');
  const [step, setStep] = useState('checkout');
  const [bookingCode, setBookingCode] = useState('');

  useEffect(() => {
    setStep('checkout');
    setBookingCode('');
  }, [item?.id]);

  if (!item) return null;

  const fromLabel = scenario?.from?.shortName || scenario?.from?.name || 'Start';
  const toLabel = scenario?.to?.shortName || scenario?.to?.name || 'Ziel';
  const isShared = item.type === 'shared-ride';
  const priceText =
    item.priceEur === 0
      ? item.dticketApplied
        ? '0,00 € (im Deutschlandticket enthalten)'
        : '0,00 € (im VRN-Ticket enthalten)'
      : `${item.priceEur.toFixed(2).replace('.', ',')} €`;

  const handleBook = () => {
    const code = `KL-${Math.floor(100000 + Math.random() * 900000)}`;
    setBookingCode(code);
    setStep('confirmed');
    onConfirmBooking({
      id: code,
      title: item.name,
      routeLabel: `${fromLabel} → ${toLabel}`,
      provider: item.provider || item.providers?.join(' + '),
      priceEur: item.priceEur,
      durationMin: item.durationMin,
      payment: PAYMENT_METHODS.find((p) => p.id === selectedPayment)?.label,
      isShared,
      pickupInfo: item.pickupInfo || item.departure,
      bookedAt: new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }),
      steps: item.steps || [],
    });
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div className="w-full max-w-md overflow-hidden rounded-t-xl border border-neutral-200 bg-white shadow-xl sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
          <div>
            <p className="text-[11px] font-medium text-neutral-500">
              {step === 'checkout' ? 'Direktbuchung' : 'Ticket ausgestellt'}
            </p>
            <h3 className="text-base font-semibold text-neutral-900">{item.name}</h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Schließen"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 'checkout' ? (
          <div className="space-y-4 p-5">
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3.5 text-sm">
              <div className="flex items-center justify-between font-medium text-neutral-900">
                <span className="truncate">
                  {fromLabel} → {toLabel}
                </span>
                <span className="tabular shrink-0 text-neutral-600">{item.durationMin} Min</span>
              </div>
              {item.pickupInfo && (
                <p className="mt-1 text-xs text-neutral-600">{item.pickupInfo}</p>
              )}
              {item.steps && item.steps.length > 0 && (
                <ul className="mt-2.5 space-y-1 border-t border-neutral-200 pt-2.5">
                  {item.steps.map((s, idx) => (
                    <li key={idx} className="flex items-center justify-between gap-2 text-xs text-neutral-700">
                      <span className="truncate">{s.label}</span>
                      <span className="tabular shrink-0 font-medium text-neutral-900">
                        {s.priceEur > 0 ? `${s.priceEur.toFixed(2).replace('.', ',')} €` : 'inkl.'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-neutral-600">Zahlungsart</p>
              <div className="divide-y divide-neutral-200 overflow-hidden rounded-lg border border-neutral-200">
                {PAYMENT_METHODS.map((pm) => {
                  const active = selectedPayment === pm.id;
                  return (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => setSelectedPayment(pm.id)}
                      className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left transition ${
                        active ? 'bg-neutral-50' : 'bg-white hover:bg-neutral-50'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-medium text-neutral-900">{pm.label}</div>
                        <div className="text-xs text-neutral-500">{pm.subtitle}</div>
                      </div>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                          active
                            ? 'border-neutral-900 bg-neutral-900 text-white'
                            : 'border-neutral-300'
                        }`}
                      >
                        {active && <Check className="h-2.5 w-2.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={handleBook}
              className="tabular flex w-full items-center justify-center gap-2 rounded-lg bg-[#042449] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#0a366b]"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Verbindlich buchen · {priceText}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4 p-5 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <Check className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-base font-semibold text-neutral-900">Buchung bestätigt</h4>
              <p className="mt-1 text-xs text-neutral-600">
                Ticket und Entsperrcode wurden unter „Tickets“ gespeichert.
              </p>
            </div>

            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
              <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-md border border-neutral-200 bg-white p-2">
                <QrCode className="h-24 w-24 text-neutral-900" />
              </div>
              <p className="tabular mt-2.5 font-mono text-sm font-semibold tracking-wider text-neutral-900">
                {bookingCode}
              </p>
              <p className="mt-0.5 text-xs text-neutral-500">
                {item.provider || item.providers?.join(' + ')} · {priceText}
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-lg bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-neutral-800"
            >
              Schließen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
