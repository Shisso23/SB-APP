import type { User } from 'firebase/auth';
import { getReferralTicket } from '../referrals/attribution';
import { metaContextHeader } from '../meta/preferences';
import { publicClient } from '../api/client';

const SESSION_KEY = 'predictxi_visitor_session_key';

const getVisitorKey = (): string => {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem(SESSION_KEY, key);
    return key;
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
};

/** Advertising identifiers belong only in the opt-in Meta tracking flow. */
const withoutAdAttribution = (value: string): string => {
  if (!value) return '';
  try {
    const relative = value.startsWith('/');
    const url = new URL(value, window.location.origin);
    const advertisingKeys = Array.from(url.searchParams.keys()).filter(key => /^(?:fbclid$|_fb[pc]$|utm_)/i.test(key));
    if (!advertisingKeys.length) return value;
    advertisingKeys.forEach(key => url.searchParams.delete(key));
    return relative ? `${url.pathname}${url.search}${url.hash}` : url.href;
  } catch { return ''; }
};

export const recordVisitorPageView = async (path: string, user?: Pick<User, 'getIdToken'> | null) => {
  if (/^\/admin(?:[/?#]|$)/i.test(path)) return;
  try {
    // Admin status is server-owned. Send the token only to this public
    // endpoint so it can omit authenticated staff without changing auth UI.
    const token = user ? await user.getIdToken() : null;
    const referral = token ? getReferralTicket() : undefined;
    const metaContext = token ? metaContextHeader() : undefined;
    await publicClient.post('/analytics/visitor/', {
      visitorKey: getVisitorKey(),
      pagePath: withoutAdAttribution(path),
      referrer: withoutAdAttribution(document.referrer),
    }, token ? { headers: {
      Authorization: `Bearer ${token}`,
      ...(referral ? { 'X-Referral-Ticket': referral } : {}),
      ...(metaContext ? { 'X-Meta-Context': metaContext } : {}),
    } } : undefined);
  } catch {
    // Analytics must never block or change the browsing experience.
  }
};
