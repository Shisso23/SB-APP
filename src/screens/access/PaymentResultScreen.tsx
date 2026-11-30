import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  accessStateOf, clearCheckoutAttempt, describeRemaining, formatExpiry, getMe,
  getPurchaseStatus, paymentStatusOf, readCheckoutAttempt, verifyPurchase,
} from '../../services/access';
import { useAuth } from '../../services/auth/AuthProvider';
import type { MeResponse, PurchaseStatusResponse } from '../../services/access/types';
import { ReferralPrompt } from '../referrals/ReferralPrompt';

const POLL_ATTEMPTS = 5;
const POLL_INTERVAL_MS = 3000;
const deskPath = '/BetAndFixturesScreen';

const PaymentResultScreen: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { initialising, user } = useAuth();
  const search = new URLSearchParams(location.search);
  const hint = search.get('status') ?? 'success';
  const ozowReturn = search.get('provider') === 'ozow';
  const [savedAttempt] = useState(readCheckoutAttempt);
  const urlAttempt = search.get('attempt');
  const contextId = (location.state as { attemptId?: number } | null)?.attemptId
    ?? (urlAttempt && /^\d+$/.test(urlAttempt) ? Number(urlAttempt) : savedAttempt);
  const attemptId = contextId && Number.isSafeInteger(contextId) && contextId > 0 ? contextId : null;
  const requestKey = `${user?.uid}:${attemptId}:${hint}:${ozowReturn}`;

  const [result, setResult] = useState<{
    key: string; purchase: PurchaseStatusResponse | null; me: MeResponse | null; error: boolean;
  }>();
  const [refreshIndex, setRefreshIndex] = useState(0);
  const state = result?.key === requestKey && user ? result : null;
  const purchase = state?.purchase;
  const accessState = accessStateOf(state?.me ?? null);
  const status = purchase ? paymentStatusOf(purchase) : undefined;
  const returnOutcome = (!attemptId || (!ozowReturn && purchase?.provider !== 'ozow')) &&
    (hint === 'cancelled' || hint === 'failed') ? hint : undefined;

  useEffect(() => {
    if (initialising || !user?.uid) return;
    let active = true;
    let timer: number | undefined;

    const check = async (index: number) => {
      try {
        let purchase = attemptId ? (await getPurchaseStatus(attemptId)).data : null;
        if (purchase?.provider === 'ozow' && paymentStatusOf(purchase) === 'pending' && (index === 0 || index === POLL_ATTEMPTS)) {
          purchase = (await verifyPurchase(purchase.id)).data;
        }
        if (!active) return;
        const me = (await getMe()).data;
        if (!active) return;
        setResult({ key: requestKey, purchase, me, error: false });
        if (purchase && paymentStatusOf(purchase) !== 'pending') {
          if (readCheckoutAttempt() === attemptId) clearCheckoutAttempt();
          return;
        }
        if (!ozowReturn && purchase?.provider !== 'ozow' && hint === 'cancelled') {
          if (readCheckoutAttempt() === attemptId) clearCheckoutAttempt();
          return;
        }
      } catch {
        if (!active) return;
        setResult(previous => ({
          key: requestKey, purchase: previous?.key === requestKey ? previous.purchase : null,
          me: previous?.key === requestKey ? previous.me : null, error: true,
        }));
      }
      if (active && attemptId && index < POLL_ATTEMPTS) {
        timer = window.setTimeout(() => void check(index + 1), POLL_INTERVAL_MS);
      }
    };

    void check(0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [attemptId, hint, initialising, ozowReturn, refreshIndex, requestKey, user?.uid]);

  const retry = () => setRefreshIndex(index => index + 1);
  const retryPath = purchase ? `/access?${new URLSearchParams({ product: purchase.product_code })}` : '/access';
  const canGenerate = accessState === 'active';

  if (initialising || (user && !state)) {
    return <Shell><p role="status" className="text-slate-300">Confirming your payment…</p></Shell>;
  }
  if (!user) {
    return <Shell>
      <h1 className="text-xl font-bold">Payment status</h1>
      <p className="mt-2 text-slate-300">Sign in to check this payment.</p>
      <Link to="#account" className="mt-4 inline-block text-emerald-200 underline">Sign in</Link>
    </Shell>;
  }

  const confirmed = status === 'successful';
  if (confirmed || (canGenerate && !attemptId && !ozowReturn && hint === 'success')) {
    const remaining = describeRemaining(state?.me ?? null);
    const expiry = formatExpiry(state?.me?.prediction_access_ends_at);
    return <Shell>
      <h1 className="mb-2 text-xl font-bold text-emerald-300">{confirmed ? 'Payment confirmed' : 'Premium access is active'}</h1>
      {purchase?.product_name && <p className="font-semibold">{purchase.product_name}</p>}
      {remaining && <p className="mt-1 text-sm text-slate-200">{remaining}</p>}
      {expiry && <p className="text-sm text-slate-200">Access ends on {expiry}.</p>}
      <PrimaryButton onClick={() => navigate(canGenerate ? deskPath : '/access')}>
        {canGenerate ? 'Generate Predictions' : 'View access passes'}
      </PrimaryButton>
      {confirmed && <ReferralPrompt />}
    </Shell>;
  }

  const cancellation = status === 'cancelled' || (status !== 'failed' && returnOutcome === 'cancelled');
  const failed = (status && status !== 'pending' && !cancellation) || returnOutcome === 'failed';
  const pending = !cancellation && !failed && Boolean(attemptId || ozowReturn);
  return <Shell>
    <h1 className="mb-2 text-xl font-bold">
      {cancellation ? 'Checkout cancelled' : failed ? 'Payment was not completed'
        : pending ? 'Still confirming your payment…' : 'We could not confirm your payment'}
    </h1>
    <p className="text-slate-300">
      {cancellation ? 'You can start checkout again whenever you are ready.' : failed
        ? 'You can try again with either available payment method.'
        : 'Access activates once your payment is verified. You can safely leave this page.'}
    </p>
    {state?.error && <p role="alert" className="mt-3 text-sm text-amber-200">
      We could not reach the service. This does not mean the payment failed. Try checking again.
    </p>}
    {cancellation || failed
      ? <PrimaryButton onClick={() => navigate(retryPath)}>Return to checkout</PrimaryButton>
      : <PrimaryButton onClick={retry}>Refresh status</PrimaryButton>}
    {canGenerate && <Link to={deskPath} className="mt-3 block text-sm text-emerald-200 underline">Use your current premium access</Link>}
    <Link to="/access/payments" className="mt-3 block text-sm text-slate-300 underline">Payment history</Link>
    <Link to="/history" className="mt-3 block text-sm text-slate-300 underline">Explore free results</Link>
  </Shell>;
};

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <main className="flex min-h-screen items-start justify-center bg-[#0d1626] px-4 py-12 text-white sm:py-20">
    <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#152136] px-6 py-8 text-center">{children}</div>
  </main>
);

const PrimaryButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" onClick={onClick}
    className="mt-5 min-h-[44px] rounded-lg bg-emerald-300 px-5 py-2 font-bold text-slate-900 hover:bg-emerald-200">
    {children}
  </button>
);

export default PaymentResultScreen;
