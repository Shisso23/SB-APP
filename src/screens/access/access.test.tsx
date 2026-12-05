/**
 * Stage 3 frontend tests: access passes, checkout, and payment result.
 *
 * These assert the security-critical properties:
 *  - the browser supplies a product code and provider without an amount or user ID,
 *  - the PayFast payload is used verbatim (never recomputed client-side),
 *  - a success redirect alone NEVER reports active access,
 *  - checkout errors never claim the payment failed.
 */
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

jest.mock('../../services/access', () => {
  const actual = jest.requireActual('../../services/access');
  return {
    __esModule: true,
    ...actual,
    getAccessProducts: jest.fn(),
    getMe: jest.fn(),
    startCheckout: jest.fn(),
    getPurchaseStatus: jest.fn(),
    getMyPayments: jest.fn(),
    verifyPurchase: jest.fn(),
  };
});

import {
  clearCheckoutAttempt,
  getAccessProducts,
  getMe,
  getMyPayments,
  getPurchaseStatus,
  readCheckoutAttempt,
  rememberCheckoutAttempt,
  startCheckout,
  verifyPurchase,
} from '../../services/access';
import AccessPassesScreen from './AccessPassesScreen';
import PaymentRedirectScreen from './PaymentRedirectScreen';
import PaymentResultScreen from './PaymentResultScreen';
import PaymentHistoryScreen from './PaymentHistoryScreen';

const mockAuth: { user: { uid: string } | null; initialising: boolean } = { user: { uid: 'uid' }, initialising: false };
jest.mock('../../services/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const productsMock = getAccessProducts as jest.Mock;
const meMock = getMe as jest.Mock;
const checkoutMock = startCheckout as jest.Mock;
const statusMock = getPurchaseStatus as jest.Mock;

const product = {
  code: 'pxi-30d',
  name: '30-Day Predictions Pass',
  price_amount: '99.00',
  currency: 'ZAR',
  duration_days: 30,
};

const noAccess = {
  id: 1,
  firebase_uid: 'uid',
  has_prediction_access: false,
  prediction_access_starts_at: null,
  prediction_access_ends_at: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  clearCheckoutAttempt();
  mockAuth.user = { uid: 'uid' };
  mockAuth.initialising = false;
});

const renderAt = (path: string, ui: React.ReactElement, state?: unknown) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state }]}>
      <Routes>
        <Route path="/access" element={ui} />
        <Route path="/access/checkout" element={ui} />
        <Route path="/access/result" element={ui} />
        <Route path="/BetAndFixturesScreen" element={<h1>Prediction Desk</h1>} />
      </Routes>
    </MemoryRouter>,
  );

describe('AccessPassesScreen', () => {
  it('renders prices, durations and derived benefits from the server', async () => {
    productsMock.mockResolvedValue({ data: { products: [product] } });
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access', <AccessPassesScreen />);

    expect(await screen.findByText('30-Day Predictions Pass')).toBeInTheDocument();
    // Price comes straight from the server payload.
    expect(screen.getByText('R99.00')).toBeInTheDocument();
    expect(screen.getByText('30 days of access')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose 30-Day Predictions Pass' })).toBeEnabled();
  });

  it('lets guests see prices and prompts for an account after they choose a pass', async () => {
    mockAuth.user = null;
    productsMock.mockResolvedValue({ data: { products: [product] } });
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access', <AccessPassesScreen />);
    expect(screen.getByRole('link', { name: 'Explore free daily picks and results' })).toHaveAttribute('href', '/history');
    const choose = await screen.findByRole('button', { name: 'Choose 30-Day Predictions Pass' });
    expect(screen.getByText('R99.00')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
    expect(meMock).not.toHaveBeenCalled();

    fireEvent.click(choose);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/access?product=pxi-30d&join=1#account');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/access?product=pxi-30d#account');
    expect(screen.queryByRole('button', { name: 'Continue to PayFast' })).not.toBeInTheDocument();
    expect(checkoutMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Choose a different pass' }));
    expect(screen.getByRole('button', { name: 'Choose 30-Day Predictions Pass' })).toBeVisible();
  });

  it('shows checkout is unavailable to guests when no gateways are offered', async () => {
    mockAuth.user = null;
    productsMock.mockResolvedValue({ data: { products: [product], checkout_providers: [] } });
    renderAt('/access', <AccessPassesScreen />);

    fireEvent.click(await screen.findByRole('button', { name: 'Choose 30-Day Predictions Pass' }));
    expect(screen.getByText('Checkout is currently unavailable.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
    expect(checkoutMock).not.toHaveBeenCalled();
  });

  it('renders every configured pass using the catalogue values', async () => {
    const catalogue = [
      { ...product, code: 'day', name: 'Day Pass', duration_days: 1, price_amount: '23.45' },
      { ...product, code: 'week', name: '7-Day Pass', duration_days: 7, price_amount: '64.10' },
      { ...product, code: 'monthly', name: 'Monthly Pass', duration_days: 30, price_amount: '123.45' },
      { ...product, code: 'quarter', name: '3-Month Pass', duration_days: 91, price_amount: '401.25' },
    ];
    productsMock.mockResolvedValue({ data: { products: catalogue } });
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access', <AccessPassesScreen />);
    for (const pass of catalogue) {
      const row = (await screen.findByRole('heading', { name: pass.name })).closest('li');
      expect(row).toHaveTextContent(`R${pass.price_amount}`);
      expect(row).toHaveTextContent(`${pass.duration_days} ${pass.duration_days === 1 ? 'day' : 'days'} of access`);
    }
  });

  it('shows an empty state when the server sells no passes', async () => {
    productsMock.mockResolvedValue({ data: { products: [] } });
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access', <AccessPassesScreen />);
    expect(await screen.findByText('No passes are on sale right now.')).toBeInTheDocument();
  });

  it('shows a retryable error when loading fails', async () => {
    productsMock.mockRejectedValue(new Error('boom'));
    meMock.mockRejectedValue(new Error('boom'));
    renderAt('/access', <AccessPassesScreen />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('surfaces expired access distinctly from no access', async () => {
    productsMock.mockResolvedValue({ data: { products: [product] } });
    meMock.mockResolvedValue({
      data: {
        ...noAccess,
        prediction_access_ends_at: '2026-01-01T00:00:00Z',
      },
    });
    renderAt('/access', <AccessPassesScreen />);
    expect(await screen.findByText('Your premium access has expired.')).toBeInTheDocument();
  });

  it('reports active access with remaining time and expiry', async () => {
    productsMock.mockResolvedValue({ data: { products: [product] } });
    // Add an hour of slack so the assertion cannot trip on the millisecond
    // boundary between "10 days" and "9 days".
    const future = new Date(Date.now() + 10 * 86_400_000 + 3_600_000).toISOString();
    meMock.mockResolvedValue({
      data: { ...noAccess, has_prediction_access: true, prediction_access_ends_at: future },
    });
    renderAt('/access', <AccessPassesScreen />);
    expect(await screen.findByText('Your premium access is active.')).toBeInTheDocument();
    expect(screen.getByText(/days remaining/)).toBeInTheDocument();
    expect(screen.getByText(/SAST/)).toHaveAttribute('datetime', future);
    expect(screen.getByRole('link', { name: 'Generate Predictions' })).toHaveAttribute('href', '/BetAndFixturesScreen');
  });

  it('selects PayFast by default and sends the selected product and provider', async () => {
    productsMock.mockResolvedValue({ data: { products: [product] } });
    meMock.mockResolvedValue({ data: noAccess });
    checkoutMock.mockResolvedValue({
      data: { attempt_id: 1, status: 'pending', amount: '99.00', currency: 'ZAR', process_url: 'u', payfast_data: {} },
    });
    renderAt('/access', <AccessPassesScreen />);

    await userEvent.click(await screen.findByRole('button', { name: 'Choose 30-Day Predictions Pass' }));

    expect(screen.getByRole('radio', { name: 'PayFast' })).toBeChecked();
    expect(screen.getByText('30 days of premium access')).toBeVisible();
    expect(screen.getByText('R99.00')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Continue to PayFast' }));
    await waitFor(() => expect(checkoutMock).toHaveBeenCalledTimes(1));
    expect(checkoutMock).toHaveBeenCalledWith('pxi-30d', expect.any(String), 'payfast');
  });

  it('shows a generic retry message on checkout failure, never "payment failed"', async () => {
    productsMock.mockResolvedValue({ data: { products: [product] } });
    meMock.mockResolvedValue({ data: noAccess });
    checkoutMock.mockRejectedValue(new Error('network down'));
    renderAt('/access', <AccessPassesScreen />);

    await userEvent.click(await screen.findByRole('button', { name: 'Choose 30-Day Predictions Pass' }));

    await userEvent.click(screen.getByRole('button', { name: 'Continue to PayFast' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We could not start checkout. Please try again.');
    expect(alert.textContent).not.toMatch(/payment failed/i);
  });
});

describe('PaymentRedirectScreen', () => {
  it('posts the server payload verbatim to the server-provided URL', async () => {
    const checkout = {
      attempt_id: 7,
      status: 'pending',
      amount: '99.00',
      currency: 'ZAR',
      process_url: 'https://sandbox.payfast.co.za/eng/process',
      payfast_data: {
        merchant_id: '10000100',
        merchant_key: '46f0cd694581a',
        m_payment_id: 'PXI-abc123',
        amount: '99.00',
        item_name: '30-Day Predictions Pass',
        signature: 'abcdef0123456789abcdef0123456789',
      },
    };
    const { container } = renderAt('/access/checkout', <PaymentRedirectScreen />, { checkout });

    const form = container.querySelector('form');
    expect(form).toHaveAttribute('action', 'https://sandbox.payfast.co.za/eng/process');
    expect(form).toHaveAttribute('method', 'post');

    // Every field is forwarded unchanged, including the server's signature.
    const values: Record<string, string> = {};
    container.querySelectorAll('input[type="hidden"]').forEach((input) => {
      const el = input as HTMLInputElement;
      values[el.name] = el.value;
    });
    expect(values.signature).toBe('abcdef0123456789abcdef0123456789');
    expect(values.amount).toBe('99.00');
    expect(values.m_payment_id).toBe('PXI-abc123');
  });

  it('never renders a passphrase field', () => {
    const checkout = {
      attempt_id: 7,
      status: 'pending',
      amount: '99.00',
      currency: 'ZAR',
      process_url: 'https://sandbox.payfast.co.za/eng/process',
      payfast_data: { merchant_id: '1', amount: '99.00', signature: 'x' },
    };
    const { container } = renderAt('/access/checkout', <PaymentRedirectScreen />, { checkout });
    expect(container.innerHTML).not.toMatch(/passphrase/i);
  });
});

describe('PaymentResultScreen - a redirect is never proof of payment', () => {
  it('recovers the owner-scoped purchase attempt after the PayFast full-page redirect', async () => {
    rememberCheckoutAttempt(7);
    meMock.mockResolvedValue({ data: noAccess });
    statusMock.mockResolvedValue({
      data: { id: 7, status: 'declined', product_code: 'pxi-30d' },
    });

    renderAt('/access/result?status=success', <PaymentResultScreen />);

    expect(await screen.findByText('Payment was not completed')).toBeInTheDocument();
    expect(statusMock).toHaveBeenCalledWith(7);
    expect(readCheckoutAttempt()).toBeNull();
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
  });

  it('does NOT show active access when only the success hint is present', async () => {
    // Browser arrived with ?status=success, but the server says no access.
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access/result?status=success', <PaymentResultScreen />);

    await waitFor(() =>
      expect(screen.getByText('We could not confirm your payment')).toBeInTheDocument(),
    );
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    expect(screen.queryByText(/access is now active/i)).not.toBeInTheDocument();
  });

  it('waits for Firebase restoration after returning from PayFast', async () => {
    mockAuth.initialising = true;
    meMock.mockResolvedValue({
      data: { ...noAccess, has_prediction_access: true, prediction_access_ends_at: new Date(Date.now() + 86_400_000).toISOString() },
    });
    const result = <MemoryRouter initialEntries={['/access/result?status=success']}><PaymentResultScreen /></MemoryRouter>;
    const { rerender } = render(result);
    expect(meMock).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Confirming your payment');
    mockAuth.initialising = false;
    rerender(<MemoryRouter><PaymentResultScreen /></MemoryRouter>);
    expect(await screen.findByText('Premium access is active')).toBeInTheDocument();
    expect(meMock).toHaveBeenCalledTimes(1);
  });

  it('confirms the tracked payment once the backend reports its grant', async () => {
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
    meMock.mockResolvedValue({
      data: { ...noAccess, has_prediction_access: true, prediction_access_ends_at: future },
    });
    rememberCheckoutAttempt(7);
    statusMock.mockResolvedValue({ data: { id: 7, status: 'granted', product_code: 'pxi-30d' } });
    renderAt('/access/result?status=success', <PaymentResultScreen />);
    expect(await screen.findByText('Payment confirmed')).toBeInTheDocument();
    expect(readCheckoutAttempt()).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Generate Predictions' }));
    expect(screen.getByRole('heading', { name: 'Prediction Desk' })).toBeInTheDocument();
  });

  it('keeps a pending attempt pending when referral access is already active', async () => {
    rememberCheckoutAttempt(8);
    meMock.mockResolvedValue({
      data: { ...noAccess, has_prediction_access: true, prediction_access_ends_at: new Date(Date.now() + 86_400_000).toISOString() },
    });
    statusMock.mockResolvedValue({ data: { id: 8, status: 'pending', product_code: 'pxi-1d' } });
    renderAt('/access/result?status=success', <PaymentResultScreen />);
    expect(await screen.findByText('Still confirming your payment…')).toBeInTheDocument();
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Use your current premium access' })).toBeVisible();
    expect(readCheckoutAttempt()).toBe(8);
  });

  it('renders a cancellation state without claiming payment failed', async () => {
    meMock.mockResolvedValue({ data: noAccess });
    renderAt('/access/result?status=cancelled', <PaymentResultScreen />);
    expect(await screen.findByText('Checkout cancelled')).toBeInTheDocument();
    expect(screen.getByText(/You can start checkout again/)).toBeInTheDocument();
  });

  it('treats a network error as unconfirmed, not as failure', async () => {
    meMock.mockRejectedValue(new Error('offline'));
    renderAt('/access/result?status=success', <PaymentResultScreen />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/does not mean the payment failed/i);
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
  });

  it('reports a declined attempt as not completed', async () => {
    meMock.mockResolvedValue({ data: noAccess });
    statusMock.mockResolvedValue({
      data: { id: 9, status: 'declined', product_code: 'pxi-30d' },
    });
    renderAt('/access/result?status=success', <PaymentResultScreen />, { attemptId: 9 });
    expect(await screen.findByText('Payment was not completed')).toBeInTheDocument();
  });
});

describe('Ozow checkout', () => {
  const ozowCheckout = {
    attempt_id: 11,
    status: 'pending',
    provider: 'ozow',
    amount: '99.00',
    currency: 'ZAR',
    process_url: 'https://stagingpay.ozow.com/example/Secure',
  };
  const ozowPayment = {
    id: 11, provider: 'ozow', product_code: product.code, product_name: product.name,
    status: 'pending', payment_status: 'pending', amount_expected: '99.00',
    currency: 'ZAR', created_at: '2026-11-25T12:00:00Z',
  };

  it('offers both providers and guards a double click while Ozow checkout starts', async () => {
    productsMock.mockResolvedValue({ data: { products: [product], checkout_providers: ['payfast', 'ozow'] } });
    meMock.mockResolvedValue({ data: noAccess });
    checkoutMock.mockImplementation(() => new Promise(() => undefined));
    renderAt('/access', <AccessPassesScreen />);

    await userEvent.click(await screen.findByRole('button', { name: `Choose ${product.name}` }));
    await userEvent.click(screen.getByRole('radio', { name: 'Ozow' }));
    expect(screen.getByRole('radio', { name: 'Ozow' })).toBeChecked();
    await userEvent.dblClick(screen.getByRole('button', { name: 'Continue to Ozow' }));
    expect(screen.getByRole('button', { name: 'Starting checkout…' })).toBeDisabled();
    expect(checkoutMock).toHaveBeenCalledTimes(1);
    expect(checkoutMock).toHaveBeenCalledWith(product.code, expect.any(String), 'ozow');
  });

  it('opens the hosted URL once and remembers the purchase across a full-page redirect', async () => {
    const redirect = jest.fn();
    const { container } = renderAt('/access/checkout', <PaymentRedirectScreen redirect={redirect} />, { checkout: ozowCheckout });
    expect(container.querySelector('form')).toBeNull();
    await waitFor(() => expect(redirect).toHaveBeenCalledTimes(1));
    expect(redirect).toHaveBeenCalledWith(ozowCheckout.process_url);
    expect(readCheckoutAttempt()).toBe(11);
  });

  it('keeps a pending payment pending and refreshes access after the backend verifies it', async () => {
    const expiry = new Date(Date.now() + 86_400_000).toISOString();
    statusMock.mockResolvedValue({ data: ozowPayment });
    (verifyPurchase as jest.Mock)
      .mockResolvedValueOnce({ data: ozowPayment })
      .mockResolvedValueOnce({ data: { ...ozowPayment, status: 'granted', payment_status: 'successful' } });
    meMock.mockResolvedValueOnce({ data: noAccess }).mockResolvedValue({
      data: { ...noAccess, has_prediction_access: true, prediction_access_ends_at: expiry },
    });

    renderAt('/access/result?status=success&provider=ozow&attempt=11', <PaymentResultScreen />);
    expect(await screen.findByText('Still confirming your payment…')).toBeInTheDocument();
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByText('Payment confirmed')).toBeInTheDocument();
    expect(screen.getByText(product.name)).toBeInTheDocument();
    expect(screen.getByText(/Access ends on/)).toBeInTheDocument();
    expect(verifyPurchase).toHaveBeenCalledWith(11);
  });

  it('automatically displays confirmation when a later poll sees the webhook grant', async () => {
    jest.useFakeTimers();
    try {
      meMock.mockResolvedValue({ data: noAccess });
      statusMock.mockResolvedValueOnce({ data: ozowPayment }).mockResolvedValue({
        data: { ...ozowPayment, status: 'granted', payment_status: 'successful' },
      });
      (verifyPurchase as jest.Mock).mockResolvedValue({ data: ozowPayment });
      renderAt('/access/result?status=success&provider=ozow&attempt=11', <PaymentResultScreen />);
      expect(await screen.findByText('Still confirming your payment…')).toBeInTheDocument();
      await act(async () => { jest.advanceTimersByTime(3000); });
      expect(screen.getByText('Payment confirmed')).toBeInTheDocument();
      await act(async () => { jest.advanceTimersByTime(30_000); });
      expect(statusMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['cancelled', 'Checkout cancelled'],
    ['failed', 'Payment was not completed'],
  ])('returns a %s customer to the same product and lets them switch to PayFast', async (status, heading) => {
    productsMock.mockResolvedValue({ data: { products: [product], checkout_providers: ['payfast', 'ozow'] } });
    meMock.mockResolvedValue({ data: noAccess });
    statusMock.mockResolvedValue({ data: { ...ozowPayment, status: 'declined', payment_status: status } });
    checkoutMock.mockResolvedValue({ data: ozowCheckout });
    render(
      <MemoryRouter initialEntries={[`/access/result?status=${status}&provider=ozow&attempt=11`]}>
        <Routes>
          <Route path="/access/result" element={<PaymentResultScreen />} />
          <Route path="/access" element={<AccessPassesScreen />} />
          <Route path="/access/checkout" element={<p>Redirecting</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Return to checkout' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue to PayFast' }));
    await waitFor(() => expect(checkoutMock).toHaveBeenCalledWith(product.code, expect.any(String), 'payfast'));
  });

  it('lists customer payments with their provider, amount, status and date', async () => {
    (getMyPayments as jest.Mock).mockResolvedValue({ data: { results: [
      { ...ozowPayment, status: 'granted', payment_status: 'successful' },
      { ...ozowPayment, id: 12, product_name: 'Daily Pass', amount_expected: '9.99', provider: 'payfast' },
    ] } });
    render(<MemoryRouter><PaymentHistoryScreen /></MemoryRouter>);
    expect(await screen.findByText(product.name)).toBeInTheDocument();
    expect(screen.getByText(/Ozow ·/)).toBeInTheDocument();
    expect(screen.getByText(/PayFast ·/)).toBeInTheDocument();
    expect(screen.getByText('Successful')).toBeInTheDocument();
    expect(screen.getByText('R9.99')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pending · Check status' })).toHaveAttribute('href', '/access/result?status=pending&attempt=12');
  });
});
