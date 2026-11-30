import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../services/auth/AuthProvider';
import { formatExpiry, formatPrice, getMyPayments, paymentStatusLabel, providerLabel } from '../../services/access';
import type { PaymentPage } from '../../services/access/types';

function Payments({ uid }: { uid: string }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ page: number; revision: number; data?: PaymentPage }>();
  useEffect(() => {
    let active = true;
    getMyPayments(page).then(({ data }) => {
      if (active) setResult({ page, revision, data });
    }).catch(() => {
      if (active) setResult({ page, revision });
    });
    return () => { active = false; };
  }, [page, revision, uid]);
  const current = result?.page === page && result.revision === revision ? result : undefined;

  if (!current) return <p role="status">Loading your payments…</p>;
  if (!current.data) return <div>
    <p role="alert">We could not load your payments.</p>
    <button type="button" className="min-h-[44px] text-emerald-200 underline" onClick={() => setRevision(value => value + 1)}>Try again</button>
  </div>;
  const { results, previous, next } = current.data;
  if (!results.length) return <p>Your payments will appear here once you start checkout.</p>;

  return <>
    <ul className="divide-y divide-slate-700">
      {results.map(payment => (
        <li key={payment.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <h2 className="font-bold">{payment.product_name ?? payment.product_code}</h2>
            <p className="text-sm text-slate-300">{providerLabel(payment.provider)} · {formatExpiry(payment.paid_at ?? payment.created_at)}</p>
          </div>
          <div className="min-w-[7rem] text-right">
            <p className="font-bold tabular-nums">{formatPrice(payment.amount_confirmed ?? payment.amount_expected, payment.currency)}</p>
            {paymentStatusLabel(payment) === 'Pending' ? (
              <Link to={`/access/result?status=pending&attempt=${payment.id}`} className="text-sm text-emerald-200 underline">Pending · Check status</Link>
            ) : <p className="text-sm text-slate-300">{paymentStatusLabel(payment)}</p>}
          </div>
        </li>
      ))}
    </ul>
    {(previous || next) && <nav aria-label="Payment history pages" className="mt-4 flex items-center justify-between text-sm">
      <button type="button" onClick={() => setPage(value => value - 1)} disabled={!previous} className="min-h-[44px] underline disabled:opacity-50">Previous</button>
      <span>Page {page}</span>
      <button type="button" onClick={() => setPage(value => value + 1)} disabled={!next} className="min-h-[44px] underline disabled:opacity-50">Next</button>
    </nav>}
  </>;
}

export default function PaymentHistoryScreen() {
  const { user, initialising } = useAuth();
  return <main className="min-h-screen bg-[#0d1626] px-4 py-10 text-white sm:py-14">
    <section className="mx-auto w-full max-w-3xl rounded-2xl border border-slate-700 bg-[#152136] p-5 sm:p-8">
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-extrabold">Payment history</h1>
        <Link to="/access" className="min-h-[44px] text-sm font-semibold leading-[44px] text-emerald-200 underline">Access passes</Link>
      </header>
      {initialising ? <p role="status">Checking your session…</p> : user
        ? <Payments key={user.uid} uid={user.uid} />
        : <Link to="#account" className="text-emerald-200 underline">Sign in to view your payments</Link>}
    </section>
  </main>;
}
