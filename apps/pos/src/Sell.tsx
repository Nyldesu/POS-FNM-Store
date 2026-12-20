import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { money, toCents } from './format';
import { History } from './History';
import { MemberPanel } from './Member';
import { PayDialog } from './Pay';
import { ReceiptView } from './Receipt';
import { ShiftDialog } from './Shift';
import { Cart, CartLine, Category, Discount, Product, Quote, Settings, ShiftSummary, Staff } from './types';
import { Modal, useToast } from './ui';

interface Props {
  staff: Staff; settings: Settings; shift: ShiftSummary;
  setShift: (s: ShiftSummary | null) => void; onLogout: () => void;
}

const emptyCart: Cart = { lines: [] };
const cartBody = (c: Cart) => ({
  lines: c.lines.map((l) => ({ productId: l.productId, qty: l.qty, discount: l.discount, priceOverrideCents: l.priceOverrideCents })),
  orderDiscount: c.orderDiscount,
  memberId: c.member?.id,
  redeemPoints: c.redeemPoints || undefined,
});

export function Sell({ staff, settings, shift, setShift, onLogout }: Props) {
  const toast = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [cat, setCat] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<Cart>(emptyCart);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [dialog, setDialog] = useState<null | 'pay' | 'history' | 'shift' | 'parked' | 'orderDiscount' | { line: CartLine }>(null);
  const [receipt, setReceipt] = useState<any>(null);
  const [clockedIn, setClockedIn] = useState<boolean | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);

  const loadProducts = () => api<Product[]>('GET', '/products').then(setProducts).catch((e) => toast(e.message));
  useEffect(() => {
    loadProducts();
    api<Category[]>('GET', '/categories').then(setCats);
    api('GET', '/auth/staff/me').then((m) => setClockedIn(!!m.clockedInAt));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Server prices the cart (discounts, tax, points) as it changes
  useEffect(() => {
    if (!cart.lines.length) { setQuote(null); return; }
    const t = setTimeout(() => {
      api<Quote>('POST', '/sales/quote', cartBody(cart)).then(setQuote).catch((e) => toast(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [cart]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => (cat === 'all' || p.categoryId === cat) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)));
  }, [products, cat, search]);

  const add = (p: Product, qty = 1) => {
    setCart((c) => {
      const existing = c.lines.find((l) => l.productId === p.id && !l.discount && l.priceOverrideCents === undefined);
      const lines = existing
        ? c.lines.map((l) => (l === existing ? { ...l, qty: l.qty + qty } : l))
        : [...c.lines, { key: crypto.randomUUID(), productId: p.id, name: p.name, qty, unitPriceCents: p.priceCents }];
      return { ...c, lines };
    });
    if (p.trackStock && p.stock <= 0) toast(`${p.name}: stock shows 0. Check the shelf count.`);
  };

  /** Scanner input: product barcode/SKU, or a member QR code. */
  const onScan = async (code: string) => {
    const c = code.trim();
    if (!c) return;
    try {
      if (c.startsWith('MBR.')) {
        const r = await api('POST', '/members/scan', { code: c });
        setCart((x) => ({ ...x, member: r.member, redeemToken: r.redeemToken }));
        toast(`Member: ${r.member.name}`, 'ok');
      } else {
        add(await api<Product>('GET', `/products/lookup/${encodeURIComponent(c)}`));
      }
      setSearch('');
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'NOT_FOUND')) toast((e as Error).message);
      // Not an exact code: leave it as a search filter
    }
  };

  const park = async () => {
    const label = cart.member?.name ?? `Cart ${new Date().toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}`;
    try {
      await api('POST', '/parked', { label, cart: { ...cart, redeemToken: undefined } });
      setCart(emptyCart);
      toast('Sale parked', 'ok');
    } catch (e) { toast((e as Error).message); }
  };

  const done = (sale: any) => {
    setReceipt(sale);
    setCart(emptyCart);
    setDialog(null);
    loadProducts();
    api<ShiftSummary | null>('GET', '/shifts/current').then(setShift);
  };

  const itemCount = cart.lines.reduce((a, l) => a + l.qty, 0);

  return (
    <div className="sell">
      <header className="topbar">
        <strong>{settings.store.storeName}</strong>
        <span className="muted">{staff.name} · {staff.role.toLowerCase()}</span>
        <span className="spacer" />
        <button className="ghost" onClick={async () => { const r = await api('POST', '/auth/staff/clock'); setClockedIn(r.clockedIn); toast(r.clockedIn ? 'Clocked in' : 'Clocked out', 'ok'); }}>
          {clockedIn ? 'Clock out' : 'Clock in'}
        </button>
        <button className="ghost" onClick={() => setDialog('parked')}>Parked</button>
        <button className="ghost" onClick={() => setDialog('history')}>Sales</button>
        <button className="ghost" onClick={() => setDialog('shift')}>Shift</button>
        <button className="ghost" onClick={onLogout}>Lock</button>
      </header>

      <section className="catalog">
        <input
          ref={scanRef} id="scan" className="scan" placeholder="Scan barcode or member QR, or type to search"
          value={search} onChange={(e) => setSearch(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') onScan(search); }}
        />
        <nav className="cats">
          <button className={cat === 'all' ? 'on' : ''} onClick={() => setCat('all')}>All</button>
          {cats.map((c) => <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>)}
        </nav>
        <div className="grid">
          {shown.map((p) => (
            <button key={p.id} className="tile" onClick={() => { add(p); scanRef.current?.focus(); }}>
              <span className="name">{p.name}</span>
              <span className="price">{money(p.priceCents)}</span>
              {p.trackStock && <span className={'stock' + (p.stock <= 5 ? ' low' : '')}>{p.stock} left</span>}
            </button>
          ))}
          {!shown.length && <p className="muted">No products match.</p>}
        </div>
      </section>

      <aside className="cart">
        <MemberPanel cart={cart} setCart={setCart} settings={settings} quote={quote} />
        <ul className="lines">
          {cart.lines.map((l, i) => {
            const q = quote?.lines[i]?.productId === l.productId ? quote.lines[i] : undefined;
            const disc = q ? q.lineDiscountCents : 0;
            return (
              <li key={l.key} onClick={() => setDialog({ line: l })}>
                <span className="qty">{l.qty}×</span>
                <span className="lname">
                  {l.name}
                  {l.priceOverrideCents !== undefined && <small> · price {money(l.priceOverrideCents)}</small>}
                  {disc > 0 && <small className="disc"> · −{money(disc)}</small>}
                </span>
                <span className="amt">{money((l.priceOverrideCents ?? l.unitPriceCents) * l.qty - disc)}</span>
              </li>
            );
          })}
          {!cart.lines.length && <li className="empty muted">Tap a product or scan a barcode to start a sale.</li>}
        </ul>

        {quote && (
          <dl className="totals">
            <dt>Subtotal</dt><dd>{money(quote.subtotalCents)}</dd>
            {quote.discountCents > 0 && <><dt>Discounts</dt><dd>−{money(quote.discountCents)}</dd></>}
            {quote.pointsDiscountCents > 0 && <><dt>Points ({quote.pointsRedeemed})</dt><dd>−{money(quote.pointsDiscountCents)}</dd></>}
            {settings.store.gstRateBps > 0 && <><dt>Tax {settings.store.pricesIncludeGst ? 'included' : 'added'}</dt><dd>{money(quote.taxCents)}</dd></>}
            <dt className="total">Total</dt><dd className="total">{money(quote.totalCents)}</dd>
            {cart.member && <><dt>Points to earn</dt><dd>{quote.pointsEarned + quote.pointsBonus}{quote.pointsBonus > 0 && ' 🎂'}</dd></>}
          </dl>
        )}
        {quote?.approvalRequired.length ? <p className="warn">Needs manager approval: {quote.approvalRequired.join(', ')}</p> : null}
        {quote?.redeemProblem && <p className="warn">{quote.redeemProblem}</p>}

        <div className="actions">
          <button onClick={() => setDialog('orderDiscount')} disabled={!cart.lines.length}>Discount</button>
          <button onClick={park} disabled={!cart.lines.length}>Park</button>
          <button onClick={() => setCart(emptyCart)} disabled={!cart.lines.length && !cart.member}>Clear</button>
          <button className="primary big pay" disabled={!quote || !!quote.redeemProblem} onClick={() => setDialog('pay')}>
            Pay {quote ? money(quote.totalCents) : ''} {itemCount ? <small>({itemCount} items)</small> : null}
          </button>
        </div>
      </aside>

      {dialog && typeof dialog === 'object' && (
        <LineEditor
          line={dialog.line}
          onClose={() => setDialog(null)}
          onSave={(l) => { setCart((c) => ({ ...c, lines: l ? c.lines.map((x) => (x.key === l.key ? l : x)) : c.lines.filter((x) => x.key !== dialog.line.key) })); setDialog(null); }}
        />
      )}
      {dialog === 'orderDiscount' && (
        <DiscountEditor
          title="Discount on whole order"
          value={cart.orderDiscount}
          onClose={() => setDialog(null)}
          onSave={(d) => { setCart((c) => ({ ...c, orderDiscount: d })); setDialog(null); }}
        />
      )}
      {dialog === 'pay' && quote && (
        <PayDialog cart={cart} body={cartBody(cart)} quote={quote} onClose={() => setDialog(null)} onDone={done} />
      )}
      {dialog === 'history' && <History staff={staff} onClose={() => setDialog(null)} onChanged={() => api<ShiftSummary | null>('GET', '/shifts/current').then(setShift)} />}
      {dialog === 'shift' && <ShiftDialog shift={shift} setShift={setShift} onClose={() => setDialog(null)} onClosed={onLogout} />}
      {dialog === 'parked' && (
        <Parked onClose={() => setDialog(null)} onResume={(c, id) => { setCart({ ...c, parkedSaleId: id }); setDialog(null); }} hasCart={cart.lines.length > 0} />
      )}
      {receipt && <ReceiptView sale={receipt} onClose={() => { setReceipt(null); scanRef.current?.focus(); }} />}
    </div>
  );
}

function LineEditor({ line, onClose, onSave }: { line: CartLine; onClose: () => void; onSave: (l: CartLine | null) => void }) {
  const [qty, setQty] = useState(line.qty);
  const [discount, setDiscount] = useState<Discount | undefined>(line.discount);
  const [price, setPrice] = useState(line.priceOverrideCents !== undefined ? (line.priceOverrideCents / 100).toFixed(2) : '');
  const priceCents = price ? toCents(price) : undefined;
  return (
    <Modal title={line.name} onClose={onClose}>
      <div className="row qtyrow">
        <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="One less">−</button>
        <input id="line-qty" value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1))} inputMode="numeric" />
        <button onClick={() => setQty(qty + 1)} aria-label="One more">+</button>
      </div>
      <DiscountFields value={discount} onChange={setDiscount} />
      <label>Price override (₱, needs approval)<input id="line-price" value={price} placeholder={(line.unitPriceCents / 100).toFixed(2)} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" /></label>
      <div className="row end">
        <button className="danger" onClick={() => onSave(null)}>Remove item</button>
        <span className="spacer" />
        <button className="primary" disabled={priceCents !== undefined && Number.isNaN(priceCents)} onClick={() => onSave({ ...line, qty, discount, priceOverrideCents: priceCents })}>Done</button>
      </div>
    </Modal>
  );
}

function DiscountFields({ value, onChange }: { value?: Discount; onChange: (d?: Discount) => void }) {
  const [type, setType] = useState<Discount['type']>(value?.type ?? 'PERCENT');
  const [text, setText] = useState(value ? String(value.type === 'AMOUNT' ? value.value / 100 : value.value) : '');
  useEffect(() => {
    const n = type === 'AMOUNT' ? toCents(text) : Number(text);
    onChange(text && !Number.isNaN(n) && n > 0 ? { type, value: n } : undefined);
  }, [type, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <fieldset className="discount">
      <legend>Discount</legend>
      <div className="seg">
        <button type="button" className={type === 'PERCENT' ? 'on' : ''} onClick={() => setType('PERCENT')}>%</button>
        <button type="button" className={type === 'AMOUNT' ? 'on' : ''} onClick={() => setType('AMOUNT')}>₱</button>
      </div>
      <input id="discount-value" value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" placeholder="0" />
      <div className="row">{[5, 10, 15, 20].map((p) => <button type="button" key={p} onClick={() => { setType('PERCENT'); setText(String(p)); }}>{p}%</button>)}</div>
    </fieldset>
  );
}

function DiscountEditor({ title, value, onClose, onSave }: { title: string; value?: Discount; onClose: () => void; onSave: (d?: Discount) => void }) {
  const [d, setD] = useState(value);
  return (
    <Modal title={title} onClose={onClose}>
      <DiscountFields value={value} onChange={setD} />
      <div className="row end">
        <button className="ghost" onClick={() => onSave(undefined)}>Remove discount</button>
        <button className="primary" onClick={() => onSave(d)}>Apply</button>
      </div>
    </Modal>
  );
}

function Parked({ onClose, onResume, hasCart }: { onClose: () => void; onResume: (c: Cart, id: string) => void; hasCart: boolean }) {
  const [rows, setRows] = useState<{ id: string; label: string; cart: Cart; createdAt: string }[]>([]);
  const toast = useToast();
  useEffect(() => { api('GET', '/parked').then(setRows); }, []);
  return (
    <Modal title="Parked sales" onClose={onClose}>
      {hasCart && <p className="warn">Park or clear the current cart before resuming another.</p>}
      <ul className="list">
        {rows.map((r) => (
          <li key={r.id}>
            <span>{r.label}<small className="muted"> · {r.cart.lines?.length ?? 0} items · {new Date(r.createdAt).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' })}</small></span>
            <button disabled={hasCart} onClick={() => onResume(r.cart, r.id)}>Resume</button>
            <button className="ghost" onClick={async () => { await api('DELETE', `/parked/${r.id}`); setRows(rows.filter((x) => x.id !== r.id)); toast('Deleted', 'ok'); }}>Delete</button>
          </li>
        ))}
        {!rows.length && <li className="muted">Nothing parked.</li>}
      </ul>
    </Modal>
  );
}
