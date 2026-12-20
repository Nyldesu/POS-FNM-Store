'use client';

import Link from 'next/link';
import { api, METHOD, money, today } from '@/lib/api';
import { Bars, Err, Shell, Stat, useLoad } from '@/lib/ui';

export default function Today() {
  const z = useLoad(() => api('GET', `/reports/z?date=${today()}`));
  const low = useLoad(() => api('GET', '/inventory/levels?low=1'));
  const mem = useLoad(() => api('GET', `/reports/members?from=${today()}&to=${today()}`));
  const s = z.data;
  return (
    <Shell title="Today" actions={<Link className="btn" href="/reports">Full reports</Link>}>
      <Err msg={z.error} />
      {s && (
        <>
          <div className="stats">
            <Stat label="Net sales" value={money(s.netSalesCents)} sub={`${s.transactions} transactions`} />
            <Stat label="Average basket" value={money(s.averageBasketCents)} />
            {s.gstCollectedCents > 0 && <Stat label="Tax collected" value={money(s.gstCollectedCents)} />}
            <Stat label="Refunds" value={money(s.refundsCents)} sub={`${s.refundsCount} refunds`} />
            <Stat label="Member sales" value={s.transactions ? `${Math.round((s.memberTransactions / s.transactions) * 100)}%` : '—'} sub={`${s.memberTransactions} of ${s.transactions}`} />
          </div>
          <div className="cols">
            <section className="panel">
              <h2>By payment method</h2>
              {s.byPaymentMethod.length ? (
                <Bars rows={s.byPaymentMethod.map((m: any) => ({ label: METHOD[m.method], value: m.netCents, text: money(m.netCents) }))} />
              ) : <p className="muted">No sales yet today.</p>}
            </section>
            <section className="panel">
              <h2>Low stock</h2>
              <Err msg={low.error} />
              <ul className="plain">
                {low.data?.slice(0, 10).map((p: any) => <li key={p.id}><span>{p.name}</span><strong className={p.stock <= 0 ? 'bad' : ''}>{p.stock} left</strong></li>)}
                {low.data && !low.data.length && <li className="muted">Everything is above its reorder level.</li>}
              </ul>
              {low.data?.length ? <Link href="/inventory">Go to inventory →</Link> : null}
            </section>
            {mem.data && (
              <section className="panel">
                <h2>Members</h2>
                <ul className="plain">
                  <li><span>New sign-ups today</span><strong>{mem.data.newMembers}</strong></li>
                  <li><span>Total members</span><strong>{mem.data.totalMembers}</strong></li>
                  <li><span>Unused points (value)</span><strong>{mem.data.outstandingPoints.toLocaleString()} ({money(mem.data.outstandingValueCents)})</strong></li>
                  {mem.data.pendingDeletionRequests > 0 && <li><Link href="/members?deletion=1">Deletion requests waiting</Link><strong className="bad">{mem.data.pendingDeletionRequests}</strong></li>}
                </ul>
              </section>
            )}
          </div>
        </>
      )}
    </Shell>
  );
}
