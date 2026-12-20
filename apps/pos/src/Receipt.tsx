import { useState } from 'react';
import { api } from './api';
import { dateTime, METHOD_LABEL, money } from './format';
import { Modal, useToast } from './ui';

/** Receipt on screen, printable on an 80 mm thermal printer through the browser's print dialog. */
export function ReceiptView({ sale, onClose, actions }: { sale: any; onClose: () => void; actions?: React.ReactNode }) {
  const toast = useToast();
  const [phone, setPhone] = useState('');
  const s = sale.store;
  const cash = sale.payments.find((p: any) => p.method === 'CASH');
  return (
    <Modal title={`Receipt ${sale.receiptNo}`} onClose={onClose}>
      {cash?.changeCents > 0 && <p className="change-banner">Change: {money(cash.changeCents)}</p>}
      <div className="receipt" id="receipt">
        <h3>{s.storeName}</h3>
        {s.address && <p>{s.address}</p>}
        {s.phone && <p>Tel {s.phone}</p>}
        {s.gstRegNo && <p>Tax ID: {s.gstRegNo}</p>}
        <p>{sale.receiptNo} · {dateTime(sale.createdAt)}</p>
        <p>Served by {sale.cashier}</p>
        <hr />
        <table>
          <tbody>
            {sale.lines.map((l: any) => (
              <tr key={l.id}>
                <td>{l.qty} × {l.name}{l.discountCents > 0 && <><br /><small>  discount −{money(l.discountCents)}</small></>}{l.refundedQty > 0 && <><br /><small>  refunded {l.refundedQty}</small></>}</td>
                <td className="r">{money(l.lineTotalCents + l.pointsDiscountCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <hr />
        <table>
          <tbody>
            <tr><td>Subtotal</td><td className="r">{money(sale.subtotalCents)}</td></tr>
            {sale.discountCents > 0 && <tr><td>Discounts</td><td className="r">−{money(sale.discountCents)}</td></tr>}
            {sale.pointsDiscountCents > 0 && <tr><td>Points used ({sale.pointsRedeemed})</td><td className="r">−{money(sale.pointsDiscountCents)}</td></tr>}
            <tr className="b"><td>TOTAL</td><td className="r">{money(sale.totalCents)}</td></tr>
            {s.gstRateBps > 0 && <tr><td>Tax {s.pricesIncludeGst ? 'included' : ''} ({s.gstRateBps / 100}%)</td><td className="r">{money(sale.taxCents)}</td></tr>}
            {sale.payments.map((p: any) => (
              <tr key={p.id}><td>{METHOD_LABEL[p.method]}{p.method === 'CASH' && p.tenderedCents ? ` tendered` : ''}</td><td className="r">{money(p.tenderedCents ?? p.amountCents)}</td></tr>
            ))}
            {cash?.changeCents > 0 && <tr><td>Change</td><td className="r">{money(cash.changeCents)}</td></tr>}
            {sale.refunds?.map((r: any) => <tr key={r.id}><td>Refund ({METHOD_LABEL[r.method]})</td><td className="r">−{money(r.amountCents)}</td></tr>)}
          </tbody>
        </table>
        {sale.member && (
          <>
            <hr />
            <p>Member {sale.member.name} ({sale.member.memberNo})</p>
            <p>Points earned: {sale.pointsEarned} · Balance: {sale.member.balance}</p>
          </>
        )}
        <hr />
        <p>{s.receiptFooter}</p>
      </div>
      <div className="row noprint">
        <button onClick={() => window.print()}>Print</button>
        <input id="ereceipt-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={sale.member ? 'Member phone' : 'Mobile for e-receipt'} inputMode="tel" />
        <button onClick={async () => {
          try { const r = await api('POST', `/sales/${sale.id}/send`, { phone: phone || undefined }); toast(`E-receipt sent to ${r.to}`, 'ok'); } catch (e) { toast((e as Error).message); }
        }}>Send e-receipt</button>
        {actions}
        <span className="spacer" />
        <button className="primary" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}
