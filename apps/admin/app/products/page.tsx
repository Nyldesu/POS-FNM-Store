'use client';

import { useState } from 'react';
import { api, money, toCents } from '@/lib/api';
import { Err, Modal, Shell, useLoad } from '@/lib/ui';

interface P {
  id?: string; name: string; sku: string; barcode: string | null; priceCents: number; costCents: number; categoryId: string | null;
  taxable: boolean; earnsPoints: boolean; trackStock: boolean; lowStockThreshold: number; active: boolean; stock?: number;
}
const blank: P = { name: '', sku: '', barcode: '', priceCents: 0, costCents: 0, categoryId: null, taxable: true, earnsPoints: true, trackStock: true, lowStockThreshold: 5, active: true };

export default function Products() {
  const [search, setSearch] = useState('');
  const list = useLoad(() => api<P[]>('GET', `/products?all=1${search ? `&search=${encodeURIComponent(search)}` : ''}`), [search]);
  const cats = useLoad(() => api<{ id: string; name: string }[]>('GET', '/categories'));
  const [edit, setEdit] = useState<P | null>(null);
  const [newCat, setNewCat] = useState('');
  const catName = (id: string | null) => cats.data?.find((c) => c.id === id)?.name ?? '—';

  return (
    <Shell title="Products" actions={<button className="primary" onClick={() => setEdit({ ...blank })}>Add product</button>}>
      <div className="row">
        <input id="product-search" placeholder="Search name, SKU or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <Err msg={list.error} />
      <div className="scroll">
        <table className="table">
          <thead><tr><th>Name</th><th>SKU</th><th>Category</th><th className="r">Price</th><th className="r">Cost</th><th className="r">Stock</th><th>Flags</th></tr></thead>
          <tbody>
            {list.data?.map((p) => (
              <tr key={p.id} className={'click' + (p.active ? '' : ' faded')} onClick={() => setEdit({ ...p, barcode: p.barcode ?? '' })}>
                <td>{p.name}{!p.active && <small className="muted"> (archived)</small>}</td><td>{p.sku}</td><td>{catName(p.categoryId)}</td>
                <td className="r">{money(p.priceCents)}</td><td className="r">{money(p.costCents)}</td>
                <td className="r">{p.trackStock ? p.stock : '—'}</td>
                <td className="small muted">{[!p.taxable && 'no tax', !p.earnsPoints && 'no points'].filter(Boolean).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="panel narrow">
        <h2>Categories</h2>
        <ul className="plain">{cats.data?.map((c) => <li key={c.id}>{c.name}</li>)}</ul>
        <form className="row" onSubmit={async (e) => { e.preventDefault(); await api('POST', '/categories', { name: newCat, sortOrder: cats.data?.length ?? 0 }); setNewCat(''); cats.reload(); }}>
          <input id="new-category" value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="New category" />
          <button disabled={!newCat.trim()}>Add</button>
        </form>
      </section>

      {edit && <Editor p={edit} cats={cats.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </Shell>
  );
}

function Editor({ p, cats, onClose, onSaved }: { p: P; cats: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ...p, price: (p.priceCents / 100).toFixed(2), cost: (p.costCents / 100).toFixed(2), openingStock: '' });
  const [err, setErr] = useState('');
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  const priceCents = toCents(f.price);
  const costCents = toCents(f.cost);
  return (
    <Modal title={p.id ? `Edit ${p.name}` : 'New product'} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const body: any = {
          name: f.name, sku: f.sku, barcode: f.barcode || null, priceCents, costCents, categoryId: f.categoryId || null,
          taxable: f.taxable, earnsPoints: f.earnsPoints, trackStock: f.trackStock, lowStockThreshold: Number(f.lowStockThreshold), active: f.active,
        };
        if (!p.id && f.openingStock) body.openingStock = Number(f.openingStock);
        try { await api(p.id ? 'PATCH' : 'POST', p.id ? `/products/${p.id}` : '/products', body); onSaved(); } catch (e2) { setErr((e2 as Error).message); }
      }}>
        <label>Name<input id="p-name" required value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
        <div className="grid2">
          <label>SKU<input id="p-sku" required value={f.sku} onChange={(e) => set('sku', e.target.value)} /></label>
          <label>Barcode<input id="p-barcode" value={f.barcode ?? ''} onChange={(e) => set('barcode', e.target.value)} /></label>
          <label>Price (₱){' '}<input id="p-price" inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} /></label>
          <label>Cost (₱)<input id="p-cost" inputMode="decimal" value={f.cost} onChange={(e) => set('cost', e.target.value)} /></label>
          <label>Category
            <select id="p-cat" value={f.categoryId ?? ''} onChange={(e) => set('categoryId', e.target.value || null)}>
              <option value="">None</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>Low-stock alert at<input id="p-low" inputMode="numeric" value={f.lowStockThreshold} onChange={(e) => set('lowStockThreshold', e.target.value.replace(/\D/g, ''))} /></label>
          {!p.id && <label>Opening stock<input id="p-open" inputMode="numeric" value={f.openingStock} onChange={(e) => set('openingStock', e.target.value.replace(/\D/g, ''))} /></label>}
        </div>
        <label className="check"><input id="p-tax" type="checkbox" checked={f.taxable} onChange={(e) => set('taxable', e.target.checked)} /> Taxable (only matters if a tax rate is set)</label>
        <label className="check"><input id="p-pts" type="checkbox" checked={f.earnsPoints} onChange={(e) => set('earnsPoints', e.target.checked)} /> Earns member points</label>
        <label className="check"><input id="p-track" type="checkbox" checked={f.trackStock} onChange={(e) => set('trackStock', e.target.checked)} /> Track stock</label>
        {p.id && <label className="check"><input id="p-active" type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> On sale (untick to archive)</label>}
        <Err msg={err} />
        <div className="row end"><button className="primary" disabled={Number.isNaN(priceCents) || Number.isNaN(costCents)}>Save</button></div>
      </form>
    </Modal>
  );
}
