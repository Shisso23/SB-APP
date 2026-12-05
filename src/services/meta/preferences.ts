export const META_PIXEL_ID = process.env.REACT_APP_META_PIXEL_ID?.trim() ?? '';
export const metaEnabled = process.env.REACT_APP_META_TRACKING_ENABLED === 'true' && /^[0-9]{5,32}$/.test(META_PIXEL_ID);

const day = 86_400_000;
export const PREFERENCE_KEY = 'predictxi.advertising.v1';
const ATTRIBUTION_KEY = 'predictxi.advertisingAttribution.v1';
const WITHDRAWALS_KEY = 'predictxi.advertisingWithdrawals.v1';
const signal = 'predictxi:advertising-preferences';
const consentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;
export const safeCampaignValue = /^[A-Za-z0-9_.~-]{1,100}$/;
export const safeClickId = /^[A-Za-z0-9_-]{1,512}$/;
const metaRoutes = new Set(['/', '/access', '/referrals']);

interface Preference {
  allowed: boolean;
  id?: string;
  expiresAt: number;
}

interface Attribution {
  consentId: string;
  click?: { id: string; capturedAt: number };
  campaign?: { values: Record<string, string>; capturedAt: number };
}

let acknowledgedConsent = '';

function read(key: string): unknown {
  try { return JSON.parse(window.localStorage.getItem(key) ?? 'null'); }
  catch { return null; }
}

function save(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

export function preference(): Preference | null {
  const value = read(PREFERENCE_KEY) as Preference | null;
  if (!value || value.expiresAt <= Date.now() || !Number.isFinite(value.expiresAt)) return null;
  if (value.allowed === false || (value.allowed === true && value.id && consentIdPattern.test(value.id))) return value;
  return null;
}

export function currentConsent(): string {
  const value = preference();
  return metaEnabled && value?.allowed && value.id === acknowledgedConsent ? acknowledgedConsent : '';
}

export function acknowledgeConsent(id: string) {
  if (acknowledgedConsent === id) return;
  acknowledgedConsent = id;
  window.dispatchEvent(new Event(signal));
}

export function subscribeToPreference(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === PREFERENCE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(signal, listener);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(signal, listener);
  };
}

export function pendingWithdrawals(): string[] {
  const values = read(WITHDRAWALS_KEY);
  return Array.isArray(values) ? values.filter(value => typeof value === 'string' && consentIdPattern.test(value)) : [];
}

export function removeWithdrawal(id: string) {
  save(WITHDRAWALS_KEY, pendingWithdrawals().filter(value => value !== id));
}

export function clearMetaCookies() {
  try {
    for (const key of ['_fbp', '_fbc']) {
      const expired = `${key}=; Max-Age=0; Path=/; SameSite=Lax`;
      document.cookie = expired;
      const hostname = window.location.hostname;
      document.cookie = `${expired}; Domain=${hostname}`;
      if (hostname.endsWith('.predictxi.co.za')) document.cookie = `${expired}; Domain=predictxi.co.za`;
    }
  } catch { /* Cookies may be blocked. */ }
}

export function savePreference(allowed: boolean): string | undefined {
  const previous = preference();
  if (allowed && previous?.allowed) return previous.id;
  const id = allowed ? window.crypto?.randomUUID?.() : undefined;
  if (allowed && !id) return undefined;
  if (!allowed && previous?.id) save(WITHDRAWALS_KEY, Array.from(new Set([...pendingWithdrawals(), previous.id])));
  if (!save(PREFERENCE_KEY, { allowed, id, expiresAt: Date.now() + 90 * day })) {
    // Stop in this tab even if browser storage became unavailable.
    if (!allowed) acknowledgeConsent('');
    return allowed ? undefined : previous?.id;
  }
  if (allowed && id) captureAttribution(id);
  else {
    save(ATTRIBUTION_KEY, null);
    clearMetaCookies();
  }
  window.dispatchEvent(new Event(signal));
  return allowed ? id : previous?.id;
}

export function captureAttribution(consentId: string) {
  if (!metaEnabled || preference()?.id !== consentId) return;
  const page = window.location.pathname.replace(/\/$/, '') || '/';
  if (!metaRoutes.has(page)) return;
  const params = new URLSearchParams(window.location.search);
  const click = params.get('fbclid');
  const campaign: Record<string, string> = {};
  for (const key of campaignKeys) {
    const value = params.get(key);
    if (value && safeCampaignValue.test(value)) campaign[key] = value;
  }
  if (!click && !Object.keys(campaign).length) return;
  const saved = read(ATTRIBUTION_KEY) as Attribution | null;
  const previous = saved?.consentId === consentId ? saved : { consentId };
  const now = Date.now();
  const next = { ...previous };
  if (click && safeClickId.test(click) && click !== previous.click?.id) next.click = { id: click, capturedAt: now };
  if (Object.keys(campaign).length) next.campaign = { values: campaign, capturedAt: now };
  else if (next.click !== previous.click) delete next.campaign;
  save(ATTRIBUTION_KEY, next);
}

function readMetaCookie(name: '_fbp' | '_fbc') {
  try { return document.cookie.split('; ').find(cookie => cookie.startsWith(`${name}=`))?.slice(5); }
  catch { return undefined; }
}

/** Used only on requests to PredictXI's backend. The server validates consent and every field. */
export function metaContextHeader(): string | undefined {
  const consent = currentConsent();
  const page = window.location.pathname.replace(/\/$/, '') || '/';
  if (!consent || /^\/admin$/i.test(page)) return undefined;
  const saved = read(ATTRIBUTION_KEY) as Attribution | null;
  const attribution = saved?.consentId === consent ? saved : null;
  const now = Date.now();
  const click = attribution?.click;
  const fbcCookie = readMetaCookie('_fbc');
  const fbc = click && now - click.capturedAt < 30 * day && !fbcCookie?.endsWith(`.${click.id}`)
    ? `fb.1.${click.capturedAt}.${click.id}` : fbcCookie;
  const campaign = attribution?.campaign;
  return JSON.stringify({
    consent, page: metaRoutes.has(page) ? page : '/', fbp: readMetaCookie('_fbp'), fbc,
    ...(campaign && now - campaign.capturedAt < 30 * day ? campaign.values : {}),
  });
}
