import { campaignKeys, currentConsent, META_PIXEL_ID, safeCampaignValue, safeClickId } from './preferences';

type PixelArguments = [string, ...unknown[]];
interface MetaPixel {
  (...args: PixelArguments): void;
  callMethod?: (...args: PixelArguments) => void;
  queue: PixelArguments[];
  push: MetaPixel;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
}

type MetaWindow = Window & { fbq?: MetaPixel; _fbq?: MetaPixel };

export type MetaProductData = {
  content_ids?: string[];
  content_name: string;
  content_type: 'product';
  value?: number;
  currency?: string;
  num_items?: number;
  order_id?: string;
  payment_provider?: string;
  pass_type?: string;
};

export interface MetaCheckoutEvent {
  event_id: string;
  consent_id: string;
  pixel_id: string;
  custom_data: MetaProductData;
}

let initialized = false;
let granted = false;
const checkoutEvents = new Set<string>();

function canSendPageUrl(): boolean {
  const { pathname, search, hash, origin } = window.location;
  if (!/^\/(?:access\/?)?$/.test(pathname) || (hash && hash !== '#account')) return false;

  for (const [key, value] of Array.from(new URLSearchParams(search).entries())) {
    if (key === 'fbclid' && safeClickId.test(value)) continue;
    if (key === 'join' && value === '1') continue;
    if (key === 'product' && pathname.startsWith('/access') && /^[A-Za-z0-9_-]{1,60}$/.test(value)) continue;
    if (campaignKeys.some(campaignKey => key === campaignKey) && safeCampaignValue.test(value)) continue;
    return false;
  }

  if (document.referrer) {
    const referrer = new URL(document.referrer);
    if (referrer.search || referrer.hash) return false;
    if (referrer.origin === origin && !/^\/(?:access\/?)?$/.test(referrer.pathname)) return false;
    if (referrer.origin !== origin && referrer.pathname !== '/') return false;
  }
  return true;
}

function initializePixel() {
  const browser = window as MetaWindow;
  if (initialized) return browser.fbq;
  if (!browser.fbq) {
    // Meta's Pixel bootstrap with loading deferred until advertising consent.
    const fbq = function (...args: PixelArguments) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    } as MetaPixel;
    fbq.queue = [];
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.disablePushState = true;
    browser.fbq = browser._fbq = fbq;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    script.referrerPolicy = 'strict-origin';
    document.head.appendChild(script);
  }
  const fbq = browser.fbq;
  fbq.disablePushState = true;
  fbq('consent', 'grant');
  granted = true;
  fbq('set', 'autoConfig', false, META_PIXEL_ID);
  fbq('init', META_PIXEL_ID);
  initialized = true;
  return fbq;
}

export function revokePixelConsent() {
  if (!granted) return;
  granted = false;
  try {
    const fbq = (window as MetaWindow).fbq;
    if (fbq && !fbq.callMethod && Array.isArray(fbq.queue)) {
      fbq.queue = fbq.queue.filter(args => args[0] !== 'trackSingle');
    }
    fbq?.('consent', 'revoke');
  } catch { /* Tracking has no effect on browsing. */ }
}

function track(name: string, data?: MetaProductData, eventId?: string): boolean {
  try {
    if (!currentConsent() || !canSendPageUrl()) return false;
    const fbq = initializePixel();
    if (!fbq) return false;
    if (!granted) {
      fbq('consent', 'grant');
      granted = true;
    }
    fbq('trackSingle', META_PIXEL_ID, name, data ?? {}, ...(eventId ? [{ eventID: eventId }] : []));
    return true;
  } catch { return false; }
}

export const trackPageView = () => track('PageView');
export const trackProductView = (product: MetaProductData) => track('ViewContent', product);

export function trackCheckout(event: MetaCheckoutEvent | undefined) {
  if (!event || event.pixel_id !== META_PIXEL_ID || event.consent_id !== currentConsent() || checkoutEvents.has(event.event_id)) return;
  if (track('InitiateCheckout', event.custom_data, event.event_id)) checkoutEvents.add(event.event_id);
}
