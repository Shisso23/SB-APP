import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatPrice, providerLabel, readCheckoutAttempt, rememberCheckoutAttempt } from '../../services/access';
import type { CheckoutResponse } from '../../services/access/types';

export const goToPayment = (url: string) => window.location.assign(url);

const PaymentRedirectScreen: React.FC<{ redirect?: (url: string) => void }> = ({ redirect = goToPayment }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const formRef = useRef<HTMLFormElement>(null);
  const started = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const checkout = (location.state as { checkout?: CheckoutResponse } | null)?.checkout;
  const provider = checkout?.provider ?? 'payfast';
  const label = providerLabel(provider);
  const [returned, setReturned] = useState(() => Boolean(checkout) && readCheckoutAttempt() === checkout?.attempt_id);

  const submit = useCallback(() => {
    if (!checkout || started.current || (checkout.provider !== 'ozow' && !formRef.current)) return;
    started.current = true;
    rememberCheckoutAttempt(checkout.attempt_id);
    setSubmitted(true);
    setReturned(false);
    if (checkout.provider === 'ozow') redirect(checkout.process_url);
    else formRef.current?.submit();
  }, [checkout, redirect]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        started.current = false;
        setSubmitted(false);
        setReturned(true);
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  useEffect(() => {
    if (!checkout) {
      navigate('/access', { replace: true });
      return;
    }
    if (returned) return;
    const timer = window.setTimeout(submit, 300);
    return () => window.clearTimeout(timer);
  }, [checkout, navigate, returned, submit]);

  if (!checkout) return null;

  return (
    <main className="flex flex-grow items-center justify-center bg-[#0d1626] px-4 py-16 text-white">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#152136] px-6 py-8 text-center">
        {returned ? (
          <>
            <h1 className="mb-2 text-xl font-bold">Did you finish paying?</h1>
            <p className="text-sm text-slate-300">Check your payment status if you already approved the payment with {label}.</p>
            <button type="button" onClick={() => navigate(
              `/access/result?status=pending&provider=${provider}&attempt=${checkout.attempt_id}`, { replace: true },
            )} className="mt-5 min-h-[44px] w-full rounded-lg bg-emerald-300 px-4 font-bold text-slate-900">
              Check payment status
            </button>
            {provider === 'payfast' && (
              <button type="button" onClick={submit} className="mt-3 min-h-[44px] w-full rounded-lg border border-slate-500 text-emerald-200">
                Continue to {label}
              </button>
            )}
            <button type="button" onClick={() => navigate('/access', { replace: true })} className="mt-3 min-h-[44px] text-sm underline">
              Choose a different pass
            </button>
          </>
        ) : (
          <>
            <div aria-hidden="true" className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-white/25 border-t-emerald-300" />
            <h1 role="status" className="mb-2 text-xl font-bold">
              {submitted ? `Redirecting to ${label}…` : `Connecting to ${label}…`}
            </h1>
            <p className="text-sm text-slate-300">Total {formatPrice(checkout.amount, checkout.currency)}</p>
            <button type="button" onClick={submit} disabled={submitted}
              className="mt-4 min-h-[44px] text-sm text-emerald-200 underline disabled:opacity-50">
              Continue manually
            </button>
          </>
        )}
        {checkout.provider !== 'ozow' && (
          <form ref={formRef} action={checkout.process_url} method="post" className="hidden">
            {Object.entries(checkout.payfast_data).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={String(value ?? '')} readOnly />
            ))}
          </form>
        )}
      </div>
    </main>
  );
};

export default PaymentRedirectScreen;
