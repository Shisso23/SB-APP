import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';

import type { MetaCheckoutEvent } from './pixel';

jest.mock('../api/client', () => ({
  ...jest.requireActual('../api/client'),
  publicClient: { post: jest.fn() },
}));
jest.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'buyer' }, initialising: false }),
}));
jest.mock('../access', () => ({
  ...jest.requireActual('../access'),
  getAccessProducts: jest.fn(),
  getMe: jest.fn(),
  startCheckout: jest.fn(),
}));

process.env.REACT_APP_META_TRACKING_ENABLED = 'true';
process.env.REACT_APP_META_PIXEL_ID = '123456789';

const { default: AdvertisingPreferences } = require('./AdvertisingPreferences') as typeof import('./AdvertisingPreferences');
const { default: AccessPassesScreen } = require('../../screens/access/AccessPassesScreen') as typeof import('../../screens/access/AccessPassesScreen');
const { publicClient } = require('../api/client') as typeof import('../api/client');
const { getAccessProducts, getMe, startCheckout } = require('../access') as typeof import('../access');
const { acknowledgeConsent, currentConsent, metaContextHeader } = require('./preferences') as typeof import('./preferences');
const { trackCheckout, trackPageView } = require('./pixel') as typeof import('./pixel');

const product = { code: 'daily', name: 'Daily Pass', price_amount: '19.99', currency: 'ZAR', duration_days: 1 };
const consentId = '885c805e-8e91-4a9b-9b22-91bca36967e0';
const post = publicClient.post as jest.Mock;
const pixelScript = 'script[src="https://connect.facebook.net/en_US/fbevents.js"]';
const pixelQueue = () => (window as Window & { fbq?: { queue: unknown[][] } }).fbq?.queue ?? [];
const pixelEvents = (eventName: string) => pixelQueue().filter(args => args[0] === 'trackSingle' && args[2] === eventName);

function renderRoutes() {
  return render(<BrowserRouter>
    <Link to="/access">Premium passes</Link>
    <Link to="/access?utm_source=facebook">Same access page</Link>
    <Link to="/BetAndFixturesScreen?selection=private">Predictions</Link>
    <Routes>
      <Route path="/access" element={<AccessPassesScreen />} />
      <Route path="/access/checkout" element={<p>Hosted checkout</p>} />
      <Route path="/access/result" element={<p>Payment result</p>} />
      <Route path="*" element={<p>PredictXI</p>} />
    </Routes>
    <AdvertisingPreferences />
  </BrowserRouter>);
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  acknowledgeConsent('');
  pixelQueue().splice(0);
  jest.clearAllMocks();
  Object.defineProperty(window, 'crypto', { value: { randomUUID: () => consentId }, configurable: true });
  post.mockImplementation((_url, body) => Promise.resolve({
    data: { granted: body.granted, pixel_id: body.granted ? '123456789' : null },
  }));
  (getAccessProducts as jest.Mock).mockResolvedValue({ data: { products: [product], checkout_providers: ['payfast', 'ozow'] } });
  (getMe as jest.Mock).mockResolvedValue({ data: { has_prediction_access: false } });
});

it('requires affirmative consent, initializes once and deduplicates SPA page views', async () => {
  window.history.replaceState(null, '', '/?fbclid=actual_CLICK&utm_campaign=summer');
  renderRoutes();
  expect(document.querySelector(pixelScript)).toBeNull();
  expect(metaContextHeader()).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'Allow advertising' }));
  await waitFor(() => expect(pixelEvents('PageView')).toHaveLength(1));
  expect(document.querySelectorAll(pixelScript)).toHaveLength(1);
  expect(pixelQueue()).toContainEqual(['set', 'autoConfig', false, '123456789']);
  expect(pixelQueue().filter(args => args[0] === 'init')).toEqual([['init', '123456789']]);
  expect(JSON.parse(metaContextHeader()!)).toEqual({
    consent: consentId, page: '/', fbc: expect.stringMatching(/^fb\.1\.\d{13}\.actual_CLICK$/), utm_campaign: 'summer',
  });
  fireEvent.click(screen.getByRole('link', { name: 'Premium passes' }));
  await screen.findByText(product.name);
  expect(pixelEvents('PageView')).toHaveLength(2);
  expect(pixelEvents('ViewContent')).toHaveLength(1);
  fireEvent.click(screen.getByRole('link', { name: 'Same access page' }));
  expect(pixelEvents('PageView')).toHaveLength(2);
  const context = JSON.parse(metaContextHeader()!);
  expect(context.fbc).toMatch(/actual_CLICK$/);
  expect(context.utm_source).toBe('facebook');
  fireEvent.click(screen.getByRole('link', { name: 'Predictions' }));
  expect(pixelEvents('PageView')).toHaveLength(2);
  expect(metaContextHeader()).not.toContain('selection');
  fireEvent.click(screen.getByRole('link', { name: 'Premium passes' }));
  await screen.findByText(product.name);
  expect(pixelEvents('PageView')).toHaveLength(3);
  expect(document.querySelectorAll(pixelScript)).toHaveLength(1);
});

it.each(['payfast', 'ozow'] as const)('uses the server checkout event ID for %s and never reports browser Purchase', async provider => {
  window.history.replaceState(null, '', '/access?product=daily');
  const customData = {
    content_ids: [product.code], content_name: product.name, content_type: 'product' as const,
    value: 19.99, currency: 'ZAR', order_id: 'PXI-verified-checkout',
  };
  const event = { event_id: `pxi-checkout-${provider}`, pixel_id: '123456789', consent_id: consentId, custom_data: customData };
  (startCheckout as jest.Mock).mockResolvedValue({ data: { meta_checkout: event } });
  renderRoutes();
  fireEvent.click(screen.getByRole('button', { name: 'Allow advertising' }));
  await waitFor(() => expect(currentConsent()).toBe(consentId));
  expect(await screen.findByRole('heading', { name: 'Checkout' })).toBeInTheDocument();
  expect(pixelEvents('ViewContent')).toEqual([
    ['trackSingle', '123456789', 'ViewContent', expect.objectContaining({ content_ids: ['daily'], value: 19.99 })],
  ]);
  if (provider === 'ozow') fireEvent.click(screen.getByRole('radio', { name: 'Ozow' }));
  fireEvent.click(screen.getByRole('button', { name: `Continue to ${provider === 'ozow' ? 'Ozow' : 'PayFast'}` }));
  await screen.findByText('Hosted checkout');
  expect(startCheckout).toHaveBeenCalledWith('daily', expect.any(String), provider);
  expect(pixelEvents('InitiateCheckout')).toEqual([
    ['trackSingle', '123456789', 'InitiateCheckout', customData, { eventID: event.event_id }],
  ]);
  act(() => {
    window.history.pushState(null, '', '/access');
    trackCheckout(event as MetaCheckoutEvent);
    window.history.pushState(null, '', '/access/result?status=success&attempt=1');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(pixelEvents('InitiateCheckout')).toHaveLength(1);
  expect(pixelEvents('Purchase')).toHaveLength(0);
});

it('does not initialize or pass identifiers when advertising is declined or the server declines consent', async () => {
  post.mockResolvedValue({ data: { granted: false, pixel_id: null } });
  renderRoutes();
  fireEvent.click(screen.getByRole('button', { name: 'Allow advertising' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/analytics/advertising-consent/', {
    consent_id: consentId, granted: true,
  }));
  expect(trackPageView()).toBe(false);
  expect(metaContextHeader()).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: 'Advertising preferences' }));
  fireEvent.click(screen.getByRole('button', { name: 'Decline advertising' }));
  expect(await screen.findByRole('button', { name: 'Advertising preferences' })).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/analytics/advertising-consent/', { consent_id: consentId, granted: false });
  expect(pixelEvents('PageView')).toHaveLength(0);
});

it('withdraws browser consent immediately and asks the backend to suppress queued events', async () => {
  window.history.replaceState(null, '', '/?fbclid=consented_click');
  renderRoutes();
  fireEvent.click(screen.getByRole('button', { name: 'Allow advertising' }));
  await waitFor(() => expect(currentConsent()).toBe(consentId));
  document.cookie = '_fbp=fb.1.1765000000000.12345678; Path=/';
  fireEvent.click(screen.getByRole('button', { name: 'Advertising preferences' }));
  fireEvent.click(screen.getByRole('button', { name: 'Decline advertising' }));
  await waitFor(() => expect(pixelQueue()).toContainEqual(['consent', 'revoke']));
  expect(document.cookie).not.toContain('_fbp');
  expect(metaContextHeader()).toBeUndefined();
  expect(trackPageView()).toBe(false);
  expect(post).toHaveBeenCalledWith('/analytics/advertising-consent/', { consent_id: consentId, granted: false });
});
