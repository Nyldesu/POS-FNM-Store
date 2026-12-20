'use client';

import { useState } from 'react';
import { api, METHOD, money, today } from '@/lib/api';
import { Bars, Err, Shell, Stat, useLoad } from '@/lib/ui';

export default function Reports() {
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const q = `from=${from}&to=${to}`;
  const z = useLoad(() => api('GET', `/reports/z?date=${from}`), [from]);
  const prod = useLoad(() => api('GET', `/reports/products?${q}`), [q]);
  const staff = useLoad(() => api('GET', `/reports/staff?${q}`), [q]);
  const mem = useLoad(() => api('GET', `/reports/members?${q}`), [q]);
  const [csv, setCsv] = useState('');

  return (
    <Shell title="Reports" actions={
      <div className="row">
        <label className="inline">From<input id="from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); setCsv(''); }} /></label>
        <label className="inline">To<input id="to" type="date" value={to} min={from} onChange={(e) => { setTo(e.target.value); setCsv(''); }} /></label>
        {!csv ? (
          <button onClick={async () => setCsv(URL.createObjectURL(new Blob([await api<string>('GET', `/reports/sales.csv?${q}`, undefined, true)], { type: 'text/csv' })))}>Export sales CSV</button>
        ) : <a className="btn primary" href={csv} download={`sales-${from}-to-${to}.csv`}>Download CSV</a>}
      </div>
    }>
      <section className="panel">
        <h2>End-of-day (Z) report · {from}</h2>
        <Err msg={z.error} />
        {z.data && (
          <>
            <div className="stats">
              <Stat label="Gross sales" value={money(z.data.grossSalesCents)} />
              <Stat label="Discounts" value={money(-z.data.discountsCents)} />
              <Stat label="Paid with points" value={money(-z.data.pointsRedeemedCents)} />
              <Stat label="Refunds" value={money(-z.data.refundsCents)} sub={`${z.data.refundsCount} refunds`} />
              <Stat label="Net sales" value={money(z.data.netSalesCents)} sub={`${z.data.transactions} transactions`} />
              {z.data.gstCollectedCents > 0 && <Stat label="Tax collected" value={money(z.data.gstCollectedCents)} />}
            </div>
            <table className="table">
              <thead><tr><th>Payment method</th><th className="r">Sales</th><th className="r">Refunds</th><th className="r">Net</th></tr></thead>
              <tbody>
                {z.data.byPaymentMethod.map((m: any) => (
                  <tr key={m.method}><td>{METHOD[m.method]}</td><td className="r">{money(m.salesCents)}</td><td className="r">{money(-m.refundsCents)}</td><td className="r"><strong>{money(m.netCents)}</strong></td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <div className="cols">
        <section className="panel">
          <h2>Best sellers</h2>
          <Err msg={prod.error} />
          {prod.data && (prod.data.products.length ? (
            <div className="scroll">
              <table className="table">
                <thead><tr><th>Product</th><th className="r">Sold</th><th className="r">Sales</th><th className="r">Margin</th></tr></thead>
                <tbody>
                  {prod.data.products.slice(0, 25).map((p: any) => (
                    <tr key={p.productId}><td>{p.name}</td><td className="r">{p.qty}</td><td className="r">{money(p.revenueCents)}</td><td className="r">{p.revenueCents ? `${Math.round(((p.revenueCents - p.costCents) / p.revenueCents) * 100)}%` : '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">No sales in this period.</p>)}
        </section>
        <section className="panel">
          <h2>By category</h2>
          {prod.data && <Bars rows={prod.data.byCategory.map((c: any) => ({ label: c.category, value: c.revenueCents, text: money(c.revenueCents) }))} />}
          <h2>By cashier</h2>
          <Err msg={staff.error} />
          {staff.data && (
            <table className="table">
              <thead><tr><th>Cashier</th><th className="r">Sales</th><th className="r">Total</th><th className="r">Discounts given</th></tr></thead>
              <tbody>{staff.data.map((s: any) => <tr key={s.userId}><td>{s.name}</td><td className="r">{s.transactions}</td><td className="r">{money(s.totalCents)}</td><td className="r">{money(s.discountsCents)}</td></tr>)}</tbody>
            </table>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Members and points</h2>
        <Err msg={mem.error} />
        {mem.data && (
          <>
            <div className="stats">
              <Stat label="Members" value={mem.data.totalMembers} sub={`${mem.data.newMembers} new in period`} />
              <Stat label="Active in period" value={mem.data.activeMembers} sub={mem.data.visitsPerActiveMember ? `${mem.data.visitsPerActiveMember.toFixed(1)} visits each` : undefined} />
              <Stat label="Agreed to marketing" value={mem.data.marketingConsented} />
              <Stat label="Unused points" value={mem.data.outstandingPoints.toLocaleString()} sub={`Worth ${money(mem.data.outstandingValueCents)} if all redeemed`} />
            </div>
            <div className="cols">
              <div>
                <h3>Member vs guest</h3>
                <table className="table">
                  <thead><tr><th></th><th className="r">Sales</th><th className="r">Average basket</th><th className="r">Total</th></tr></thead>
                  <tbody>{mem.data.memberVsGuest.map((b: any) => <tr key={b.type}><td>{b.type}</td><td className="r">{b.transactions}</td><td className="r">{money(b.averageBasketCents)}</td><td className="r">{money(b.totalCents)}</td></tr>)}</tbody>
                </table>
                <h3>Points in period</h3>
                <ul className="plain">
                  {Object.entries(mem.data.pointsInPeriod as Record<string, number>).map(([k, v]) => <li key={k}><span>{k.replace('_', ' ').toLowerCase()}</span><strong>{v > 0 ? '+' : ''}{v.toLocaleString()}</strong></li>)}
                </ul>
              </div>
              <div>
                <h3>Top members</h3>
                <table className="table">
                  <thead><tr><th>Member</th><th className="r">Visits</th><th className="r">Spend</th></tr></thead>
                  <tbody>{mem.data.topMembers.map((m: any) => <tr key={m.id}><td>{m.name} <small className="muted">{m.memberNo}</small></td><td className="r">{m.visits}</td><td className="r">{money(m.spendCents)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>
    </Shell>
  );
}
