import { useEffect, useState } from 'react';
import { api } from './api';
import { METHOD_LABEL, money, PAY_METHODS, time } from './format';
import { ReceiptView } from './Receipt';
import { Staff } from './types';
import { Modal, useToast, useWithApproval } from './ui';

/** This shift's sales (all of today for managers), reprints and refunds. */
export function History({ staff, onClose, onChanged }: { staff: Staff; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [sale, setSale] = useState<any>(null);
  const [refunding, setRefunding] = useState(false);

  const load = (query = '') => api('GET', `/sales${query ? `?q=${encodeURIComponent(query)}` : ''}`).then(setRows).catch((e) => toast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (id: string) => setSale(await api('GET', `/sales/${id}`));

  if (sale && refunding) {
    return <Refund sale={sale} onClose={() => setRefunding(false)} onDone={(s) => { setSale(s); setRefunding(false); load(q); onChanged(); }} />;
  }
  if (sale) {
    const canRefund = sale.status !== 'REFUNDED';
    return <ReceiptView sale={sale} onClose={() => setSale(null)} actions={canRefund && <button className="danger" onClick={() => setRefunding(true)}>Refund…</button>} />;
  }
  return (
    <Modal title={staff.role === 'CASHIER' ? 'Sales this shift' : "Today's sales"} onClose={onClose} wide>
      <form className="row" onSubmit={(e) => { e.preventDefault(); load(q); }}>
        <input id="receipt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Receipt number, e.g. R261220-000012" />
        <button>Find</button>
        {q && <button type="button" className="ghost" onClick={() => { setQ(''); load(); }}>Show all</button>}
      </form>
      <table className="table">
        <thead><tr><th>Time</th><th>Receipt</th><th>Member</th><th>Status</th><th className="r">Total</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => open(r.id)} className="click">
              <td>{time(r.createdAt)}</td><td>{r.receiptNo}</td><td>{r.member ?? '—'}</td>
              <td>{r.status === 'COMPLETED' ? '' : r.status.replace('_', ' ').toLowerCase()}</td>
              <td className="r">{money(r.totalCents)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={5} className="muted">No sales found.</td></tr>}
        </tbody>
      </table>
    </Modal>
  );
}

function Refund({ sale, onClose, onDone }: { sale: any; onClose: () => void; onDone: (s: any) => void }) {
  const toast = useToast();
  const withApproval = useWithApproval();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<string>(sale.payments[0]?.method ?? 'CASH');
  const [reason, setReason] = useState('');
  const lines = sale.lines.filter((l: any) => l.qty > l.refundedQty);
  const chosen = Object.entries(qty).filter(([, n]) => n > 0);
  const estimate = chosen.reduce((a, [id, n]) => {
    const l = sale.lines.find((x: any) => x.id === id);
    return a + Math.round((l.lineTotalCents * n) / l.qty);
  }, 0);
  return (
    <Modal title={`Refund · ${sale.receiptNo}`} onClose={onClose} wide>
      <table className="table">
        <thead><tr><th>Item</th><th>Bought</th><th>Refund qty</th><th className="r">Paid</th></tr></thead>
        <tbody>
          {lines.map((l: any) => (
            <tr key={l.id}>
              <td>{l.name}</td><td>{l.qty}{l.refundedQty ? ` (${l.refundedQty} refunded)` : ''}</td>
              <td>
                <div className="row qtyrow small">
                  <button onClick={() => setQty({ ...qty, [l.id]: Math.max(0, (qty[l.id] ?? 0) - 1) })}>−</button>
                  <span>{qty[l.id] ?? 0}</span>
                  <button onClick={() => setQty({ ...qty, [l.id]: Math.min(l.qty - l.refundedQty, (qty[l.id] ?? 0) + 1) })}>+</button>
                  <button className="ghost" onClick={() => setQty({ ...qty, [l.id]: l.qty - l.refundedQty })}>All</button>
                </div>
              </td>
              <td className="r">{money(l.lineTotalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="seg methods">
        {PAY_METHODS.map((k) => <button key={k} className={method === k ? 'on' : ''} onClick={() => setMethod(k)}>{METHOD_LABEL[k]}</button>)}
      </div>
      <label>Reason<input id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged, wrong size" /></label>
      {sale.member && <p className="muted small">Points earned on these items are taken back, and points used on them are returned.</p>}
      <div className="row end">
        <span className="muted">About {money(estimate)} back by {METHOD_LABEL[method]}</span>
        <button className="danger" disabled={!chosen.length || reason.trim().length < 2} onClick={async () => {
          try {
            const s = await withApproval((approval) => api('POST', `/sales/${sale.id}/refunds`, {
              lines: chosen.map(([saleLineId, n]) => ({ saleLineId, qty: n })), method, reason, approval,
            }));
            if (s) { toast('Refund done', 'ok'); onDone(s); }
          } catch (e) { toast((e as Error).message); }
        }}>Refund</button>
      </div>
    </Modal>
  );
}
