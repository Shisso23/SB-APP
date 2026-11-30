import React from 'react';
import { formatPrice, providerLabel } from '../../services/access';
import type { AccessProduct, CheckoutProvider } from '../../services/access/types';

export default function PaymentMethodPicker({ product, providers, selected, onChange, onContinue, onBack, busy, error }: {
  product: AccessProduct;
  providers: CheckoutProvider[];
  selected?: CheckoutProvider;
  onChange: (provider: CheckoutProvider) => void;
  onContinue: () => void;
  onBack: () => void;
  busy: boolean;
  error: string | null;
}) {
  return (
    <form className="mt-5 space-y-5" onSubmit={event => { event.preventDefault(); onContinue(); }} aria-busy={busy}>
      <div className="flex flex-wrap justify-between gap-3 rounded-xl bg-[#0d1626] p-4">
        <div>
          <h3 className="font-bold">{product.name}</h3>
          <p className="text-sm text-slate-300">{product.duration_days} {product.duration_days === 1 ? 'day' : 'days'} of premium access</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-300">Total</p>
          <p className="text-lg font-extrabold tabular-nums">{formatPrice(product.price_amount, product.currency)}</p>
        </div>
      </div>
      {providers.length ? (
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="mb-2 text-sm font-bold">Payment method</legend>
          {providers.map(provider => (
            <label key={provider} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selected === provider ? 'border-emerald-300 bg-emerald-300/10' : 'border-slate-600'}`}>
              <input type="radio" name="payment-method" value={provider} checked={selected === provider}
                onChange={() => onChange(provider)} aria-label={providerLabel(provider)} className="h-4 w-4 shrink-0 accent-emerald-300" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{providerLabel(provider)}</span>
                <span className="block text-sm text-slate-300">
                  {provider === 'ozow' ? 'Pay securely from your bank account.' : 'Secure checkout with PayFast.'}
                </span>
              </span>
              {provider === 'payfast' ? (
                <img src={`${process.env.PUBLIC_URL}/payment-brands/payfast.jpg`} alt="" className="h-10 w-24 shrink-0 rounded object-contain" />
              ) : (
                <span className="block h-12 w-28 shrink-0 overflow-hidden rounded bg-white">
                  <img src={`${process.env.PUBLIC_URL}/payment-brands/ozow.png`} alt="" className="relative -left-8 h-12 w-auto max-w-none" />
                </span>
              )}
            </label>
          ))}
        </fieldset>
      ) : <p role="status" className="text-sm text-slate-300">Checkout is currently unavailable.</p>}
      {error && <p role="alert" className="rounded-xl border border-rose-300/40 bg-rose-400/10 p-3 text-sm text-rose-100">{error}</p>}
      <button type="submit" disabled={busy || !selected}
        className="min-h-[44px] w-full rounded-lg bg-emerald-300 px-4 py-2.5 text-sm font-bold text-slate-900 enabled:hover:bg-emerald-200 disabled:opacity-50">
        {busy ? 'Starting checkout…' : selected ? `Continue to ${providerLabel(selected)}` : 'Continue to payment'}
      </button>
      <button type="button" disabled={busy} onClick={onBack}
        className="min-h-[44px] text-sm font-semibold text-emerald-300 underline underline-offset-4 disabled:opacity-50">
        Choose a different pass
      </button>
    </form>
  );
}
