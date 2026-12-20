'use client';

import { useState } from 'react';
import { api, dt } from '@/lib/api';
import { Err, Modal, Shell, useLoad } from '@/lib/ui';

const REASONS = { RECEIVED: 'Received from supplier', DAMAGED: 'Damaged / written off', COUNT: 'Stock count (set to counted number)', ADJUSTMENT: 'Other adjustment (+/−)' };

export default function Inventory() {
  const [lowOnly, setLowOnly] = useState(false);
  const list = useLoad(() => api('GET', `/inventory/levels${lowOnly ? '?low=1' : ''}`), [lowOnly]);
  const [adjust, setAdjust] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  return (
    <Shell title="Inventory">
      <label className="check"><input id="low-only" type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> Show low stock only</label>
      <Err msg={list.error} />
      <div className="scroll">
        <table className="table">
          <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th className="r">In stock</th><th className="r">Alert at</th><th></th></tr></thead>
          <tbody>
            {list.data?.map((p: any) => (
              <tr key={p.id}>
                <td>{p.name}</td><td>{p.sku}</td><td>{p.category ?? '—'}</td>
                <td className={'r' + (p.low ? ' bad' : '')}><strong>{p.stock}</strong></td><td className="r">{p.lowStockThreshold}</td>
                <td className="r nowrap">
                  <button onClick={() => setAdjust(p)}>Adjust</button>{' '}
                  <button className="ghost" onClick={async () => setHistory({ p, rows: await api('GET', `/inventory/movements/${p.id}`) })}>History</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adjust && <Adjust p={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); list.reload(); }} />}
      {history && (
        <Modal title={`${history.p.name}: stock history`} onClose={() => setHistory(null)}>
          <table className="table">
            <thead><tr><th>When</th><th>Reason</th><th className="r">Change</th><th>Note</th></tr></thead>
            <tbody>{history.rows.map((m: any) => <tr key={m.id}><td>{dt(m.createdAt)}</td><td>{m.reason.toLowerCase()}</td><td className="r">{m.qty > 0 ? '+' : ''}{m.qty}</td><td>{m.note}</td></tr>)}</tbody>
          </table>
        </Modal>
      )}
    </Shell>
  );
}

function Adjust({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<keyof typeof REASONS>('RECEIVED');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const n = Number(qty);
  return (
    <Modal title={`Adjust ${p.name} (now ${p.stock})`} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { await api('POST', '/inventory/adjust', { productId: p.id, reason, qty: n, note: note || undefined }); onDone(); } catch (e2) { setErr((e2 as Error).message); }
      }}>
        <label>Reason
          <select id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value as keyof typeof REASONS)}>
            {Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>{reason === 'COUNT' ? 'Counted on shelf' : reason === 'ADJUSTMENT' ? 'Change (use − to reduce)' : 'Quantity'}
          <input id="adj-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d-]/g, ''))} autoFocus />
        </label>
        <label>Note<input id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Supplier invoice no." /></label>
        <Err msg={err} />
        <div className="row end"><button className="primary" disabled={!qty || Number.isNaN(n)}>Save</button></div>
      </form>
    </Modal>
  );
}
