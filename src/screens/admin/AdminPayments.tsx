import React, { useCallback, useState } from 'react';
import { formatPrice, paymentStatusLabel, providerLabel } from '../../services/access';
import type { AdminPaymentsResponse } from '../../services/admin/types';
import { getAdminPayments } from '../../services/admin';
import AdminPaymentGateways from './AdminPaymentGateways';
import { Badge, Feedback, Pagination, Panel, sastTime } from './admin-ui';
import useAdminResource from './useAdminResource';

const filters = [
  ['pending', 'Pending'], ['successful', 'Successful'], ['cancelled', 'Cancelled'],
  ['failed', 'Failed'], ['needs_review', 'Needs review'], ['expired', 'Expired'], ['refunded', 'Refunded'],
];

function ConversionSummary({ summary }: { summary: NonNullable<AdminPaymentsResponse['conversion_summary']> }) {
  return <>
    <Panel title={`Business conversions · last ${summary.days} days`}>
      <dl className="ax-metrics">
        <div className="ax-metric"><dt>Customer accounts created</dt><dd>{summary.new_customer_accounts}</dd></div>
        <div className="ax-metric"><dt>Live checkouts started</dt><dd>{summary.checkouts}</dd></div>
        <div className="ax-metric"><dt>Confirmed live purchases</dt><dd>{summary.paid_purchases}</dd></div>
        <div className="ax-metric"><dt>Checkout conversion rate</dt><dd>{summary.purchase_rate === null ? '—' :
          new Intl.NumberFormat('en-ZA', { style: 'percent', maximumFractionDigits: 1 }).format(summary.purchase_rate)}</dd>
          <small>{summary.checkout_purchases} paid from this period’s checkouts</small></div>
      </dl>
      {summary.purchases_by_pass_and_provider.length > 0 && <div className="ax-table-wrap">
        <table className="ax-table">
          <caption className="text-left font-semibold">Confirmed live payments by pass and provider</caption>
          <thead><tr><th scope="col">Pass</th><th scope="col">Provider</th><th scope="col">Purchases</th><th scope="col">Revenue</th></tr></thead>
          <tbody>{summary.purchases_by_pass_and_provider.map(row => <tr key={`${row.product_code}:${row.provider}:${row.currency}`}>
            <td>{row.product_name}</td><td>{providerLabel(row.provider)}</td><td>{row.count}</td><td>{formatPrice(row.revenue, row.currency)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </Panel>
    <Panel title={`Meta server delivery · last ${summary.days} days`}>
      {summary.delivery_by_event.length ? <ul className="grid gap-2 sm:grid-cols-2">
        {summary.delivery_by_event.map(row => <li key={`${row.event_name}:${row.state}`}>
          {row.event_name} · {row.state} · {row.count}
        </li>)}
      </ul> : <p>No production Meta events have been queued in this period.</p>}
    </Panel>
  </>;
}

export default function AdminPayments() {
  const [query, setQuery] = useState({ page: 1, provider: '', status: '', reference: '' });
  const [reference, setReference] = useState('');
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => getAdminPayments(query.page, query.provider, query.status, query.reference), [query]);
  const { data, error, loading } = useAdminResource(JSON.stringify({ query, revision }), load);
  return <>
    <AdminPaymentGateways />
    {data?.conversion_summary && <ConversionSummary summary={data.conversion_summary} />}
    {data && !data.conversion_summary && <dl className="ax-metrics" aria-label="Gross successful payments by provider">
      {data.revenue_by_provider.map(row => (
        <div className="ax-metric" key={`${row.provider}:${row.currency}`}>
          <dt>{providerLabel(row.provider)} gross sales</dt>
          <dd>{formatPrice(row.amount, row.currency)}</dd>
          <small>{row.payments} successful {row.payments === 1 ? 'payment' : 'payments'}</small>
        </div>
      ))}
    </dl>}
    <Panel title="Transactions" action={
      <button type="button" className="ax-button" disabled={loading} onClick={() => setRevision(value => value + 1)}>Refresh</button>
    }>
      <form className="ax-toolbar" onSubmit={event => {
        event.preventDefault();
        setQuery(value => ({ ...value, page: 1, reference: reference.trim() }));
        setRevision(value => value + 1);
      }}>
        <label>Provider <select value={query.provider} onChange={event => setQuery({ ...query, page: 1, provider: event.target.value })}>
          <option value="">All providers</option><option value="payfast">PayFast</option><option value="ozow">Ozow</option>
        </select></label>
        <label>Payment status <select value={query.status} onChange={event => setQuery({ ...query, page: 1, status: event.target.value })}>
          <option value="">All statuses</option>
          {filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label htmlFor="payment-reference">Reference</label>
        <input id="payment-reference" type="search" value={reference} maxLength={200}
          onChange={event => setReference(event.target.value)} placeholder="Merchant or provider reference" />
        <button className="ax-button ax-primary" type="submit">Search</button>
      </form>
      {loading && <Feedback>Loading payments…</Feedback>}
      {error && <Feedback error>Could not load payments. Try refreshing.</Feedback>}
      {data && !data.results.length && <p className="ax-empty">No matching payments.</p>}
      {data && data.results.length > 0 && <>
        <div className="ax-table-wrap" role="region" tabIndex={0} aria-label="Payment transactions">
          <table className="ax-table"><thead><tr>
            {['Purchase', 'Amount', 'Payment status', 'Verification and access', 'References'].map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead><tbody>
            {data.results.map(payment => <tr key={payment.id}>
              <td><strong>{payment.product_name ?? payment.product_code}</strong>
                <p className="ax-muted break-all text-xs">{payment.customer_email || 'No email on record'}</p>
                <p className="ax-muted text-xs">#{payment.id} · {sastTime(payment.paid_at ?? payment.created_at)} SAST</p></td>
              <td><strong>{formatPrice(payment.amount_confirmed ?? payment.amount_expected, payment.currency)}</strong>
                <p className="ax-muted text-xs">{payment.amount_confirmed ? 'Confirmed' : 'Expected'}</p></td>
              <td><Badge state={payment.status} label={paymentStatusLabel(payment)} />
                <p className="mt-1 text-xs">{providerLabel(payment.provider)}{(payment.checkout_is_test || payment.ozow_environment === 'staging') && ' · Test'}</p>
                {payment.failure_code && <p className="ax-muted text-xs">{payment.failure_code}</p>}</td>
              <td><strong>{payment.verification_status === 'verified' ? 'Provider verified'
                : payment.verification_status === 'awaiting_verification' ? 'Awaiting verification' : 'Unverified'}</strong>
                {payment.verified_at && <p className="ax-muted text-xs">{sastTime(payment.verified_at)} SAST</p>}
                {payment.provider_status && <p className="ax-muted text-xs">{payment.provider_status}</p>}
                {payment.status === 'provider_confirmed' &&
                  <p className="mt-1 text-xs text-amber-800">Provider confirmed · grant pending on this attempt</p>}
                <p className="mt-1 text-xs">{payment.access_ends_at ? `Grant recorded · ends ${sastTime(payment.access_ends_at)} SAST` : 'No access grant'}</p></td>
              <td><details><summary className="cursor-pointer font-semibold">View references</summary>
                <p className="mt-1 break-all text-xs">Merchant · {payment.merchant_reference ?? 'Unavailable'}</p>
                <p className="break-all text-xs">Provider · {payment.transaction_reference ?? 'Unavailable'}</p>
              </details>
              {payment.meta_delivery && payment.meta_delivery.length > 0 && <details className="mt-2">
                <summary className="cursor-pointer font-semibold">Meta delivery</summary>
                <ul>{payment.meta_delivery.map(event => <li key={event.event} className="mt-1 text-xs">
                  {event.event} · {event.state}{event.test_mode && ' · Test'} · {Math.max(0, event.tries - 1)} retries
                  {event.last_result && <p className="ax-muted">{event.last_result.replace(/_/g, ' ')}</p>}
                  {Object.entries(event.campaign).map(([key, value]) => <p key={key} className="break-all">
                    {key.replace('utm_', '')} · {value}
                  </p>)}
                </li>)}</ul>
              </details>}</td>
            </tr>)}
          </tbody></table>
        </div>
        <Pagination page={query.page} totalPages={Math.ceil(data.count / 50)}
          onPage={page => setQuery(value => ({ ...value, page }))} />
      </>}
    </Panel>
  </>;
}
