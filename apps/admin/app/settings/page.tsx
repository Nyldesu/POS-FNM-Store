'use client';

import { useEffect, useState } from 'react';
import { api, toCents } from '@/lib/api';
import { Err, Shell, useLoad } from '@/lib/ui';

export default function Settings() {
  const s = useLoad(() => api('GET', '/settings'));
  return (
    <Shell title="Settings">
      <Err msg={s.error} />
      {s.data && (
        <div className="cols">
          <StoreForm initial={s.data.store} />
          <LoyaltyForm initial={s.data.loyalty} />
        </div>
      )}
    </Shell>
  );
}

function useSaver(path: string) {
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const save = async (b: object) => {
    setMsg(''); setErr('');
    try { await api('PUT', path, b); setMsg('Saved'); } catch (e) { setErr((e as Error).message); }
  };
  return { msg, err, save };
}

function StoreForm({ initial }: { initial: any }) {
  const [f, setF] = useState({ ...initial, gstRate: String(initial.gstRateBps / 100) });
  const { msg, err, save } = useSaver('/settings/store');
  const t = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="panel" onSubmit={(e) => {
      e.preventDefault();
      save({
        storeName: f.storeName, address: f.address, phone: f.phone, gstRegNo: f.gstRegNo, receiptFooter: f.receiptFooter,
        gstRateBps: Math.round(Number(f.gstRate) * 100), pricesIncludeGst: f.pricesIncludeGst,
        discountApprovalPercent: Number(f.discountApprovalPercent), idleLockSeconds: Number(f.idleLockSeconds),
      });
    }}>
      <h2>Store and receipts</h2>
      <label>Store name<input id="st-name" value={f.storeName} onChange={t('storeName')} /></label>
      <label>Address<input id="st-addr" value={f.address} onChange={t('address')} /></label>
      <div className="grid2">
        <label>Phone<input id="st-phone" value={f.phone} onChange={t('phone')} /></label>
        <label>Tax ID (optional, shown on receipts)<input id="st-gst" value={f.gstRegNo} onChange={t('gstRegNo')} /></label>
        <label>Tax rate (%), 0 = no tax<input id="st-rate" inputMode="decimal" value={f.gstRate} onChange={t('gstRate')} /></label>
        <label>Discount needing approval (above %)<input id="st-disc" inputMode="numeric" value={f.discountApprovalPercent} onChange={t('discountApprovalPercent')} /></label>
        <label>Lock till after (seconds idle)<input id="st-idle" inputMode="numeric" value={f.idleLockSeconds} onChange={t('idleLockSeconds')} /></label>
      </div>
      <label className="check"><input id="st-incl" type="checkbox" checked={f.pricesIncludeGst} onChange={(e) => setF({ ...f, pricesIncludeGst: e.target.checked })} /> Shelf prices already include tax (only matters if the tax rate is above 0)</label>
      <label>Receipt footer<input id="st-footer" value={f.receiptFooter} onChange={t('receiptFooter')} /></label>
      <Err msg={err} />{msg && <p className="ok">{msg}</p>}
      <button className="primary">Save store settings</button>
    </form>
  );
}

function LoyaltyForm({ initial }: { initial: any }) {
  const [f, setF] = useState({ ...initial, spendPesos: String((initial.spendPerPointCents ?? 1000) / 100) });
  const { msg, err, save } = useSaver('/settings/loyalty');
  const n = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '') });
  const [example, setExample] = useState('');
  useEffect(() => {
    const spend = 100;
    const per = toCents(String(f.spendPesos)) || 1;
    const earned = Math.floor((spend * 100) / per);
    const worth = Number(f.pointsPerDollarOff) ? (earned / Number(f.pointsPerDollarOff)).toFixed(2) : '0';
    setExample(`A ₱${spend} purchase earns ${earned} points, worth ₱${worth} off a later purchase. ${f.pointsPerDollarOff} points take ₱1 off.`);
  }, [f]);
  return (
    <form className="panel" onSubmit={(e) => {
      e.preventDefault();
      const b: any = { enabled: f.enabled };
      for (const k of ['pointsPerDollarOff', 'minRedeemPoints', 'maxRedeemPercent', 'expiryMonths', 'birthdayMultiplier', 'reminderDaysBefore']) b[k] = Number(f[k]);
      b.spendPerPointCents = toCents(String(f.spendPesos));
      save(b);
    }}>
      <h2>Membership points</h2>
      <label className="check"><input id="ly-on" type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Points programme is on</label>
      <div className="grid2">
        <label>Spend ₱ to earn 1 point<input id="ly-earn" inputMode="decimal" value={f.spendPesos} onChange={(e) => setF({ ...f, spendPesos: e.target.value })} /></label>
        <label>Points for ₱1 off<input id="ly-value" inputMode="numeric" value={f.pointsPerDollarOff} onChange={n('pointsPerDollarOff')} /></label>
        <label>Minimum points to redeem<input id="ly-min" inputMode="numeric" value={f.minRedeemPoints} onChange={n('minRedeemPoints')} /></label>
        <label>Points can pay up to (% of bill)<input id="ly-max" inputMode="numeric" value={f.maxRedeemPercent} onChange={n('maxRedeemPercent')} /></label>
        <label>Points expire after (months, 0 = never)<input id="ly-exp" inputMode="numeric" value={f.expiryMonths} onChange={n('expiryMonths')} /></label>
        <label>Remind members (days before expiry)<input id="ly-rem" inputMode="numeric" value={f.reminderDaysBefore} onChange={n('reminderDaysBefore')} /></label>
        <label>Birthday-month multiplier<input id="ly-bday" inputMode="numeric" value={f.birthdayMultiplier} onChange={n('birthdayMultiplier')} /></label>
      </div>
      <p className="muted small">{example} Changes apply to new sales; points already earned keep their expiry date.</p>
      <Err msg={err} />{msg && <p className="ok">{msg}</p>}
      <button className="primary" disabled={!(toCents(String(f.spendPesos)) > 0)}>Save points rules</button>
    </form>
  );
}
