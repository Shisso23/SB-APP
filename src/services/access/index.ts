import { apiClient, apiGet, publicGet } from '../api/client';
import type {
  AccessProductsResponse,
  CheckoutResponse,
  CheckoutProvider,
  PaymentPage,
  MeResponse,
  PurchaseStatusResponse,
} from './types';

const productsEndpoint = '/access/products/';
const checkoutEndpoint = '/access/checkout/';
const purchaseEndpoint = (attemptId: number) => `/access/purchases/${attemptId}/`;
const meEndpoint = '/me/';

/** List the passes the server is currently selling. */
export const getAccessProducts = () => publicGet<AccessProductsResponse>(productsEndpoint);

/** The provider and product code are the only checkout selections sent by the customer. */
export const startCheckout = (productCode: string, idempotencyKey: string, provider?: CheckoutProvider) =>
  apiClient.post<CheckoutResponse>(
    checkoutEndpoint,
    { product_code: productCode, ...(provider && { provider }) },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );

export const verifyPurchase = (attemptId: number) =>
  apiClient.post<PurchaseStatusResponse>(`${purchaseEndpoint(attemptId)}verify/`);

export const getMyPayments = (page: number) => apiGet<PaymentPage>('/me/payments/', { params: { page } });

export const providerLabel = (provider: string): string =>
  ({ payfast: 'PayFast', ozow: 'Ozow', '1voucher': '1Voucher', ott: 'OTT Voucher', blu: 'Blu Voucher' }[provider] ?? provider);

export const paymentStatusOf = (purchase: PurchaseStatusResponse) => purchase.payment_status ?? (
  purchase.status === 'granted' ? 'successful' :
    purchase.status === 'declined' ? (purchase.failure_code?.toLowerCase() === 'cancelled' ? 'cancelled' : 'failed') :
      purchase.status === 'expired' || purchase.status === 'refunded' ? purchase.status : 'pending'
);
export const paymentStatusLabel = (purchase: PurchaseStatusResponse) => ({
  pending: 'Pending', successful: 'Successful', cancelled: 'Cancelled', failed: 'Failed',
  expired: 'Expired', refunded: 'Refunded',
}[paymentStatusOf(purchase)]);

/** Owner-scoped purchase status. Used for pending/success confirmation. */
export const getPurchaseStatus = (attemptId: number) =>
  apiGet<PurchaseStatusResponse>(purchaseEndpoint(attemptId));

/**
 * Current entitlement, including the access window.
 *
 * This is the ONLY thing that may mark premium access as active. It is read
 * fresh (never cached) after any payment interaction.
 */
export const getMe = () => apiGet<MeResponse>(meEndpoint);

/**
 * Generate a client-side idempotency key.
 *
 * This is not a secret and confers no authority; it only lets the server
 * collapse a double click into one attempt.
 */
export const newIdempotencyKey = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const random = Math.random().toString(36).slice(2);
  return `pxi-${Date.now().toString(36)}-${random}`;
};

const CHECKOUT_ATTEMPT_KEY = 'predictxi.checkoutAttempt';
const CHECKOUT_ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Remember which attempt this tab handed to the payment provider.
 *
 * The provider return redirect is a full page load, so router state is
 * lost. The id lets the result screen poll the owner-scoped status endpoint.
 * It is not a secret and grants nothing: access is still read only from `/me/`.
 */
export const rememberCheckoutAttempt = (attemptId: number) => {
  try {
    sessionStorage.setItem(CHECKOUT_ATTEMPT_KEY, JSON.stringify({ attemptId, startedAt: Date.now() }));
  } catch {
    // Storage may be unavailable; the result screen still works from `/me/`.
  }
};

export const readCheckoutAttempt = (now: number = Date.now()): number | null => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CHECKOUT_ATTEMPT_KEY) ?? 'null');
    if (Number.isInteger(saved?.attemptId) && now - saved.startedAt < CHECKOUT_ATTEMPT_TTL_MS) return saved.attemptId;
  } catch {
    // Treat unreadable storage as no pending checkout.
  }
  return null;
};

export const clearCheckoutAttempt = () => {
  try {
    sessionStorage.removeItem(CHECKOUT_ATTEMPT_KEY);
  } catch {
    // Nothing to clear.
  }
};

/** True when the current entitlement window has a future end date. */
export const isAccessActive = (me: MeResponse | null, now: number = Date.now()): boolean =>
  Boolean(me?.has_prediction_access && me.prediction_access_ends_at
    && Date.parse(me.prediction_access_ends_at) > now);

/** Exclusive kickoff cutoff. A null cutoff is reserved for server-confirmed admins. */
export const predictionHorizonOf = (me: MeResponse | null, now: number = Date.now()): number | null => {
  if (me?.is_admin === true) return null;
  if (!isAccessActive(me, now) || !me?.prediction_access_ends_at) return now;
  const expiry = Date.parse(me.prediction_access_ends_at);
  const serverCutoff = me.prediction_horizon_ends_at ? Date.parse(me.prediction_horizon_ends_at) : now + 7 * 86_400_000;
  return Number.isFinite(serverCutoff) ? Math.min(expiry, serverCutoff, now + 7 * 86_400_000) : now;
};

/** Classify entitlement state for the UI. */
export const accessStateOf = (me: MeResponse | null): 'active' | 'expired' | 'none' => {
  if (!me) return 'none';
  if (isAccessActive(me)) return 'active';
  // An end date in the past means the customer did have access and it lapsed,
  // which is a different message from "never purchased".
  if (me.prediction_access_ends_at) return 'expired';
  return 'none';
};

/** Human-readable remaining time, or null when there is no active access. */
export const describeRemaining = (me: MeResponse | null, now: Date = new Date()): string | null => {
  if (!isAccessActive(me) || !me?.prediction_access_ends_at) return null;
  const endsAt = new Date(me.prediction_access_ends_at).getTime();
  const ms = endsAt - now.getTime();
  if (ms <= 0) return null;
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return days === 1 ? '1 day remaining' : `${days} days remaining`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return hours === 1 ? '1 hour remaining' : `${hours} hours remaining`;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  return minutes === 1 ? '1 minute remaining' : `${minutes} minutes remaining`;
};

/** Format an ISO timestamp for display, or null when absent/invalid. */
export const formatExpiry = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

/**
 * Format a server price for display without inventing or recomputing it.
 *
 * The amount string comes straight from the server; only the currency symbol
 * is applied here. Falls back to the raw string for an unknown currency.
 */
export const formatPrice = (price: string, currency: string): string => {
  const symbols: Record<string, string> = { ZAR: 'R' };
  const symbol = symbols[currency.toUpperCase()];
  return symbol ? `${symbol}${price}` : `${price} ${currency.toUpperCase()}`;
};

/**
 * Derive benefit lines from server-provided product facts only.
 *
 * Deliberately makes no marketing or performance claims - it restates the
 * duration and scope that the backend already declared, plus the two
 * commercial facts a buyer needs before paying: nothing auto-renews, and
 * buying again extends rather than replaces.
 */
export const describeBenefits = (product: { duration_days: number }): string[] => {
  const days = product.duration_days;
  return [
    `Full access for ${days} ${days === 1 ? 'day' : 'days'}`,
    'All premium predictions and markets',
    'No auto-renewal — ends automatically',
    'Buy again any time to extend your access',
  ];
};
