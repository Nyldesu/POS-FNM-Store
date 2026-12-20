import { useState } from 'react';
import { api } from './api';
import { METHOD_LABEL, money, toCents } from './format';
import { Cart, Quote } from './types';
import { Keypad, Modal, useToast, useWithApproval } from './ui';

type Method = 'CASH' | 'CARD' | 'PAYNOW' | 'NETS_QR' | 'OTHER';
interface Pay { method: Method; amountCents: number; reference?: string }

/** Takes one or more payments. Card / QR are recorded here; the terminal itself is separate for now. */
export function PayDialog({ cart, body, quote, onClose, onDone }: { cart: Cart; body: object; quote: Quote; onClose: () => void; onDone: (sale: any) => void }) {
  const toast = useToast();
  const withApproval = useWithApproval();
  const [pays, setPays] = useState<Pay[]>([]);
  const [method, setMethod] = useState<Method>('CASH');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);

  const nonCash = pays.filter((p) => p.method !== 'CASH').reduce((a, p) => a + p.amountCents, 0);
  const cash = pays.filter((p) => p.method === 'CASH').reduce((a, p) => a + p.amountCents, 0);
  const remaining = Math.max(0, quote.totalCents - nonCash - cash);
  const change = Math.max(0, cash - Math.max(0, quote.totalCents - nonCash));
  const enough = nonCash + cash >= quote.totalCents;
  const entered = amount ? toCents(amount) : remaining;

  const addPay = (m: Method, cents: number) => {
    if (Number.isNaN(cents) || cents <= 0) return;
    if (m !== 'CASH' && cents > remaining) { toast('Card and QR payments cannot be more than what is due'); return; }
    setPays([...pays, { method: m, amountCents: cents, reference: ref || undefined }]);
    setAmount('');
    setRef('');
  };

  const complete = async () => {
    setBusy(true);
    try {
      const sale = await withApproval((approval) => api('POST', '/sales', {
        ...body, redeemToken: cart.redeemToken, parkedSaleId: cart.parkedSaleId, payments: pays.length ? pays : [{ method: 'CASH', amountCents: 0 }], approval,
      }));
      if (sale) onDone(sale);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Payment · ${money(quote.totalCents)}`} onClose={onClose} wide>
      <div className="pay">
        <div>
          <div className="seg methods">
            {(Object.keys(METHOD_LABEL) as Method[]).map((m) => (
              <button key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</button>
            ))}
          </div>
          <label>Amount (S$)<input id="pay-amount" value={amount} placeholder={(remaining / 100).toFixed(2)} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
          {method !== 'CASH' && <label>Reference (optional: approval code or last 4 digits)<input id="pay-ref" value={ref} onChange={(e) => setRef(e.target.value)} /></label>}
          <Keypad value={amount} onChange={setAmount} dot max={9} />
          <div className="row">
            {method === 'CASH' && [remaining, 1000, 2000, 5000, 10000].filter((v, i, a) => v > 0 && a.indexOf(v) === i && (i === 0 || v > remaining)).map((v, i) => (
              <button key={v} onClick={() => addPay('CASH', v)}>{i === 0 ? 'Exact ' : ''}{money(v)}</button>
            ))}
            <button className="primary" disabled={remaining === 0 && method !== 'CASH'} onClick={() => addPay(method, entered)}>Add {METHOD_LABEL[method]} {Number.isNaN(entered) ? '' : money(entered)}</button>
          </div>
        </div>
        <div className="paysum">
          <ul className="list">
            {pays.map((p, i) => (
              <li key={i}>
                <span>{METHOD_LABEL[p.method]}{p.reference ? ` · ${p.reference}` : ''}</span>
                <span>{money(p.amountCents)}</span>
                <button className="ghost" onClick={() => setPays(pays.filter((_, j) => j !== i))} aria-label="Remove payment">✕</button>
              </li>
            ))}
            {!pays.length && <li className="muted">No payments yet.</li>}
          </ul>
          <dl className="totals">
            <dt>Total</dt><dd>{money(quote.totalCents)}</dd>
            <dt>Paid</dt><dd>{money(nonCash + cash)}</dd>
            {!enough && <><dt className="total">Still due</dt><dd className="total">{money(remaining)}</dd></>}
            {change > 0 && <><dt className="total">Change</dt><dd className="total change">{money(change)}</dd></>}
          </dl>
          {quote.approvalRequired.length > 0 && <p className="warn small">A manager will be asked to approve: {quote.approvalRequired.join(', ')}.</p>}
          <button className="primary big" disabled={busy || (!enough && quote.totalCents > 0)} onClick={complete}>Complete sale</button>
        </div>
      </div>
    </Modal>
  );
}
