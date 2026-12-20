import { Fragment, useState } from 'react';
import { api } from './api';
import { dateTime, METHOD_LABEL, money, toCents } from './format';
import { ShiftSummary } from './types';
import { Keypad, Modal, useToast, useWithApproval } from './ui';

export function ShiftDialog({ shift, setShift, onClose, onClosed }: { shift: ShiftSummary; setShift: (s: ShiftSummary) => void; onClose: () => void; onClosed: () => void }) {
  const toast = useToast();
  const withApproval = useWithApproval();
  const [mode, setMode] = useState<null | 'CASH_IN' | 'CASH_OUT' | 'close'>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<any>(null);

  const move = async (type: 'CASH_IN' | 'CASH_OUT' | 'NO_SALE') => {
    try {
      const r = await withApproval((approval) => api('POST', '/shifts/cash', { type, amountCents: type === 'NO_SALE' ? 0 : toCents(amount), reason: reason || 'No sale', approval }));
      if (r) { setShift(r); setMode(null); setAmount(''); setReason(''); toast(type === 'NO_SALE' ? 'Drawer opened (logged)' : 'Recorded', 'ok'); }
    } catch (e) { toast((e as Error).message); }
  };

  if (result) {
    const d = result.differenceCents;
    return (
      <Modal title="Shift closed">
        <dl className="totals">
          <dt>Expected cash</dt><dd>{money(result.expectedCashCents)}</dd>
          <dt>Counted</dt><dd>{money(result.countedCashCents)}</dd>
          <dt className="total">{d === 0 ? 'Balanced' : d > 0 ? 'Over' : 'Short'}</dt><dd className={'total' + (d ? ' bad' : '')}>{money(d)}</dd>
          <dt>Sales</dt><dd>{result.salesCount} · {money(result.salesTotalCents)}</dd>
        </dl>
        <button className="primary big" onClick={onClosed}>Sign out</button>
      </Modal>
    );
  }

  return (
    <Modal title="Shift" onClose={onClose} wide>
      <p className="muted">Opened {dateTime(shift.shift.openedAt)} with a float of {money(shift.shift.openingFloatCents)}</p>
      <dl className="totals">
        <dt>Sales</dt><dd>{shift.salesCount} · {money(shift.salesTotalCents)}</dd>
        {Object.entries(shift.paymentsByMethod).map(([m, v]) => <Fragment key={m}><dt>{METHOD_LABEL[m]}</dt><dd>{money(v)}</dd></Fragment>)}
        {Object.entries(shift.refundsByMethod).map(([m, v]) => <Fragment key={'r' + m}><dt>Refunds {METHOD_LABEL[m]}</dt><dd>−{money(v)}</dd></Fragment>)}
        {shift.cashInCents > 0 && <><dt>Cash in</dt><dd>{money(shift.cashInCents)}</dd></>}
        {shift.cashOutCents > 0 && <><dt>Cash out</dt><dd>−{money(shift.cashOutCents)}</dd></>}
        <dt className="total">Cash expected in drawer</dt><dd className="total">{money(shift.expectedCashCents)}</dd>
      </dl>

      {!mode && (
        <div className="row">
          <button onClick={() => setMode('CASH_IN')}>Cash in</button>
          <button onClick={() => setMode('CASH_OUT')}>Cash out</button>
          <button onClick={() => move('NO_SALE')}>Open drawer (no sale)</button>
          <span className="spacer" />
          <button className="primary" onClick={() => setMode('close')}>Close shift…</button>
        </div>
      )}

      {(mode === 'CASH_IN' || mode === 'CASH_OUT') && (
        <form onSubmit={(e) => { e.preventDefault(); move(mode); }}>
          <h3>{mode === 'CASH_IN' ? 'Cash into drawer' : 'Cash out of drawer'}</h3>
          <label>Amount (S$)<input id="cash-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus /></label>
          <label>Reason<input id="cash-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'CASH_IN' ? 'e.g. Extra change' : 'e.g. Bank drop, petty cash: milk'} /></label>
          <div className="row end">
            <button type="button" className="ghost" onClick={() => setMode(null)}>Cancel</button>
            <button className="primary" disabled={Number.isNaN(toCents(amount)) || !toCents(amount) || reason.length < 2}>Record</button>
          </div>
        </form>
      )}

      {mode === 'close' && (
        <form onSubmit={async (e) => {
          e.preventDefault();
          try { setResult(await api('POST', '/shifts/close', { countedCashCents: toCents(amount) })); } catch (err) { toast((err as Error).message); }
        }}>
          <h3>Count the drawer</h3>
          <p className="muted small">Count all cash in the drawer, including the float, and enter the total.</p>
          <label>Counted cash (S$)<input id="counted" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus /></label>
          <Keypad value={amount} onChange={setAmount} dot max={9} />
          <div className="row end">
            <button type="button" className="ghost" onClick={() => setMode(null)}>Cancel</button>
            <button className="primary" disabled={Number.isNaN(toCents(amount))}>Close shift</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
