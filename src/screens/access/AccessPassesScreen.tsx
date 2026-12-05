import { ReferralPrompt } from '../referrals/ReferralPrompt';
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { ApiRequestError } from '../../services/api/client';
import { classifyFailure, describeFailure } from '../../services/api/failures';
import { useAuth } from '../../services/auth/AuthProvider';
import {
  accessStateOf,
  describeRemaining,
  formatPrice,
  getAccessProducts,
  getMe,
  newIdempotencyKey,
  startCheckout,
} from '../../services/access';
import type { AccessProductsResponse, CheckoutProvider, MeResponse } from '../../services/access/types';
import { useAdvertisingConsent } from '../../services/meta/AdvertisingPreferences';
import { trackCheckout, trackProductView } from '../../services/meta/pixel';
import PaymentMethodPicker from './PaymentMethodPicker';

const action = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-sm font-bold text-slate-900 hover:bg-emerald-200 disabled:opacity-50';
const terms = [
  ['Payment confirmation', 'Access starts once your payment is confirmed.'],
  ['One payment per pass', 'Your pass ends automatically at expiry. There are no recurring charges.'],
  ['Extend or renew anytime', 'Buy another pass before expiry to add time to your current access, or choose one after expiry to start again.'],
];

const formatAccessExpiry = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-ZA', {
    dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Johannesburg',
  }).format(date);
};

const AccessPassesScreen: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { user, initialising } = useAuth();
  const uid = initialising ? undefined : user?.uid;
  const [attempt, setAttempt] = useState(0);
  const [catalogue, setCatalogue] = useState<{ attempt: number; data?: AccessProductsResponse }>();
  const [account, setAccount] = useState<{ uid: string; attempt: number; me?: MeResponse; error?: string }>();
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [preferredProvider, setPreferredProvider] = useState<CheckoutProvider>('payfast');
  const [starting, setStarting] = useState(false);
  const inFlight = useRef(false);
  const key = useRef<string>();
  const checkoutContext = `${uid}:${params.get('product') ?? ''}`;
  const currentContext = useRef(checkoutContext);
  useEffect(() => {
    currentContext.current = checkoutContext;
    key.current = undefined;
    setCheckoutError(null);
    return () => { currentContext.current = ''; };
  }, [checkoutContext]);

  useEffect(() => {
    let active = true;
    void getAccessProducts().then(({ data }) => {
      if (active) setCatalogue({ attempt, data });
    }, () => {
      if (active) setCatalogue({ attempt });
    });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!uid) return;
    let active = true;
    void getMe().then(({ data }) => {
      if (active) setAccount({ uid, attempt, me: data });
    }, error => {
      if (!active) return;
      const sessionRequired = ['sign-in', 'session-expired'].includes(classifyFailure(error));
      setAccount({ uid, attempt, error: sessionRequired ? 'Please sign in again to check your current access.' :
        'We could not load your current access.' });
    });
    return () => { active = false; };
  }, [uid, attempt]);

  const loadedCatalogue = catalogue?.attempt === attempt ? catalogue : undefined;
  const currentAccount = uid && account?.uid === uid && account.attempt === attempt ? account : undefined;
  const products = loadedCatalogue?.data?.products;
  const catalogueError = loadedCatalogue && !loadedCatalogue.data ? 'We could not load available passes.' : null;
  const pageError = catalogueError ?? currentAccount?.error;
  const providers = loadedCatalogue?.data ? loadedCatalogue.data.checkout_providers ?? ['payfast'] : [];
  const selected = providers.includes(preferredProvider) ? preferredProvider : providers[0];
  const product = products?.find(item => item.code === params.get('product'));
  const consent = useAdvertisingConsent();
  const lastProductView = useRef('');
  useEffect(() => {
    if (!consent || !loadedCatalogue) return;
    const viewKey = `${consent}:${product?.code ?? 'catalogue'}`;
    if (lastProductView.current === viewKey) return;
    const tracked = trackProductView(product ? {
      content_ids: [product.code], content_name: product.name, content_type: 'product',
      value: Number(product.price_amount), currency: product.currency,
    } : {
      ...(products?.length ? { content_ids: products.map(item => item.code) } : {}),
      content_name: 'PredictXI access passes', content_type: 'product',
    });
    if (tracked) lastProductView.current = viewKey;
  }, [consent, loadedCatalogue, product, products]);
  const accountParams = new URLSearchParams(params);
  accountParams.delete('join');
  const signInSearch = accountParams.toString();
  accountParams.set('join', '1');
  const changeProduct = (code?: string) => {
    key.current = undefined;
    setCheckoutError(null);
    const next = new URLSearchParams(params);
    if (code) next.set('product', code);
    else next.delete('product');
    next.delete('join');
    setParams(next);
  };
  const handleCheckout = async () => {
    if (!uid || !product || !selected || inFlight.current) return;
    inFlight.current = true;
    setCheckoutError(null);
    setStarting(true);
    key.current ??= newIdempotencyKey();
    try {
      const response = await startCheckout(product.code, key.current, selected);
      if (currentContext.current === checkoutContext) {
        trackCheckout(response.data.meta_checkout);
        navigate('/access/checkout', { state: { checkout: response.data } });
      }
    } catch (error) {
      if (currentContext.current !== checkoutContext) return;
      const kind = classifyFailure(error);
      if (error instanceof ApiRequestError && error.status) key.current = undefined;
      setCheckoutError(kind === 'sign-in' || kind === 'session-expired'
        ? describeFailure(error) : 'We could not start checkout. Please try again.');
    } finally {
      inFlight.current = false;
      setStarting(false);
    }
  };

  const me = currentAccount?.me ?? null;
  const accessState = accessStateOf(me);
  const remaining = describeRemaining(me);
  const expiry = formatAccessExpiry(me?.prediction_access_ends_at);

  return (
    <main className="min-h-screen bg-[#0d1626] text-white">
      <header className="border-b border-slate-700">
        <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">Premium access</p>
          <h1 className="mt-3 max-w-3xl text-3xl font-extrabold tracking-tight sm:text-5xl">Unlock your own football predictions</h1>
          <p className="mt-4 max-w-2xl text-slate-300">Choose the leagues you follow, generate a personalised shortlist and explore match probabilities, team form and detailed analysis.</p>
          <Link to="/history" className="mt-4 inline-flex min-h-[44px] items-center text-sm font-semibold text-emerald-300 underline underline-offset-4">Explore free daily picks and results</Link>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl items-start gap-5 px-5 py-7 sm:px-8 lg:grid-cols-[1.6fr_1fr]">
        <section aria-labelledby="access-passes" className="min-w-0 rounded-2xl border border-slate-700 bg-[#152136] p-5 sm:p-7">
          {accessState === 'active' && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-300/40 bg-emerald-300/10 p-4">
              <div role="status">
                <p className="font-bold text-emerald-200">Your premium access is active.</p>
                {expiry && <p className="mt-1 text-sm text-slate-100">Access ends on <time dateTime={me?.prediction_access_ends_at ?? undefined}>{expiry} SAST</time>.</p>}
                {remaining && <p className="text-sm text-slate-300">{remaining}</p>}
              </div>
              <Link to="/BetAndFixturesScreen" className={action}>Generate Predictions <span aria-hidden="true">↗</span></Link>
            </div>
          )}

          <h2 id="access-passes" className="text-xl font-bold tracking-tight">{product ? 'Checkout' : accessState === 'active' ? 'Extend your access' : 'Choose an access pass'}</h2>
          {!product && <p className="mt-2 text-sm leading-relaxed text-slate-300">Every pass includes the same prediction tools for its full duration.</p>}

          {accessState === 'expired' && (
            <div role="status" className="mt-4 rounded-xl border border-amber-300/40 bg-amber-400/10 p-4 text-sm text-amber-100">
              <p className="font-semibold">Your premium access has expired.</p>
              <p className="mt-1">{expiry && `It ended on ${expiry} SAST. `}Choose a pass to continue generating predictions.</p>
            </div>
          )}

          {!loadedCatalogue && <p role="status" className="mt-5 text-sm text-slate-300">Loading available passes…</p>}
          {pageError && (
            <div className="mt-4 rounded-xl border border-amber-300/40 p-4">
              <p role="alert" className="text-sm text-amber-100">{pageError}</p>
              <button type="button" onClick={() => setAttempt(value => value + 1)} className="mt-2 min-h-[44px] text-sm font-semibold text-emerald-300 underline underline-offset-4">Try again</button>
            </div>
          )}
          {product && (initialising ? (
            <p role="status" className="mt-5 text-sm text-slate-300">Checking your session…</p>
          ) : uid || providers.length === 0 ? (
            <PaymentMethodPicker product={product} providers={providers} selected={selected}
              onChange={provider => { key.current = undefined; setCheckoutError(null); setPreferredProvider(provider); }}
              onContinue={() => void handleCheckout()} onBack={() => changeProduct()} busy={starting} error={checkoutError} />
          ) : (
            <div className="mt-5 rounded-xl border border-slate-600 bg-[#0d1626] p-4">
              <h3 className="font-bold">{product.name}</h3>
              <p className="mt-1 text-sm text-slate-300">{formatPrice(product.price_amount, product.currency)} · {product.duration_days} {product.duration_days === 1 ? 'day' : 'days'} of access</p>
              <p className="mt-3 text-sm text-slate-200">Create an account to buy this pass, or sign in if you already have one.</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <Link to={{ search: accountParams.toString(), hash: '#account' }} className={action}>Create an account</Link>
                <Link to={{ search: signInSearch, hash: '#account' }} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-emerald-300 underline underline-offset-4">Sign in</Link>
              </div>
              <button type="button" onClick={() => changeProduct()} className="mt-2 min-h-[44px] text-sm font-semibold text-emerald-300 underline underline-offset-4">Choose a different pass</button>
            </div>
          ))}

          {products?.length === 0 && (
            <p role="status" className="mt-5 text-sm text-slate-300">No passes are on sale right now.</p>
          )}
          {!product && products && products.length > 0 && (
            <ul className="mt-4 divide-y divide-slate-700">
              {products.map(product => (
                <li key={product.code} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                  <div className="flex min-w-0 flex-[1_1_13rem] items-center gap-3">
                    <svg aria-hidden="true" className="h-9 w-9 shrink-0 rounded-lg bg-emerald-300/10 p-2 text-emerald-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                      <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" />
                    </svg>
                    <div className="min-w-0 break-words">
                      <h3 className="font-bold">{product.name}</h3>
                      <p className="text-sm text-slate-300">{product.duration_days} {product.duration_days === 1 ? 'day' : 'days'} of access</p>
                    </div>
                  </div>
                  <div className="flex flex-[1_1_auto] flex-wrap items-center justify-between gap-3 sm:flex-initial">
                    <p className="text-lg font-extrabold tabular-nums">{formatPrice(product.price_amount, product.currency)}</p>
                    <button type="button" aria-label={`Choose ${product.name}`}
                      onClick={() => changeProduct(product.code)} className={action}>Choose pass</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside aria-labelledby="pass-terms" className="rounded-2xl border border-slate-700 bg-[#152136] p-5 sm:p-7">
          <h2 id="pass-terms" className="text-xl font-bold tracking-tight">How passes work</h2>
          <dl className="mt-4 space-y-4 text-sm">
            {terms.map(([label, description]) => (
              <div key={label}>
                <dt className="font-bold text-slate-100">{label}</dt>
                <dd className="mt-1 leading-relaxed text-slate-300">{description}</dd>
              </div>
            ))}
          </dl>
          {uid && <Link to="/access/payments" className="mt-5 block border-t border-slate-700 pt-4 text-sm font-semibold text-emerald-300 underline">Payment history</Link>}
          <ReferralPrompt />
        </aside>
      </div>
    </main>
  );
};

export default AccessPassesScreen;
