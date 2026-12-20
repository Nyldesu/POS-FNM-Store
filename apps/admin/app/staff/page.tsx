'use client';

import { useState } from 'react';
import { api, d, dt } from '@/lib/api';
import { Err, Modal, Shell, useLoad } from '@/lib/ui';

type Role = 'CASHIER' | 'MANAGER' | 'ADMIN';
const ROLE_HELP: Record<Role, string> = {
  CASHIER: 'Sells at the till. Refunds, big discounts and no-sale drawer opens need a manager.',
  MANAGER: 'Approves at the till, sees reports, inventory and members. Cannot change settings or staff.',
  ADMIN: 'Full access, including staff, products, prices, loyalty rules and the audit log.',
};

export default function Staff() {
  const list = useLoad(() => api('GET', '/staff'));
  const [edit, setEdit] = useState<any>(null);
  return (
    <Shell title="Staff" actions={<button className="primary" onClick={() => setEdit({})}>Add staff</button>}>
      <Err msg={list.error} />
      <table className="table">
        <thead><tr><th>Name</th><th>Staff code</th><th>Role</th><th>Back-office email</th><th>2-step</th><th>Status</th></tr></thead>
        <tbody>
          {list.data?.map((u: any) => (
            <tr key={u.id} className={'click' + (u.active ? '' : ' faded')} onClick={() => setEdit(u)}>
              <td>{u.name}</td><td>{u.staffCode}</td><td>{u.role.toLowerCase()}</td><td>{u.email ?? '—'}</td>
              <td>{u.role === 'CASHIER' ? '—' : u.totpEnabled ? 'On' : <span className="bad">Off</span>}</td>
              <td>{!u.active ? 'Deactivated' : u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <span className="bad">Locked</span> : 'Active'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">People who leave are deactivated, not deleted, so their sales stay linked to them.</p>
      <Devices />
      {edit && <Editor u={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </Shell>
  );
}

function Editor({ u, onClose, onSaved }: { u: any; onClose: () => void; onSaved: () => void }) {
  const isNew = !u.id;
  const [f, setF] = useState({ name: u.name ?? '', staffCode: u.staffCode ?? '', role: (u.role ?? 'CASHIER') as Role, pin: '', email: u.email ?? '', password: '', active: u.active ?? true });
  const [err, setErr] = useState('');
  const [clock, setClock] = useState<any[] | null>(null);
  const backOffice = f.role !== 'CASHIER';
  const save = async (extra: object = {}) => {
    setErr('');
    try {
      if (isNew) {
        await api('POST', '/staff', { name: f.name, staffCode: f.staffCode, role: f.role, pin: f.pin, email: backOffice ? f.email : undefined, password: backOffice ? f.password : undefined });
      } else {
        const b: any = { name: f.name, role: f.role, active: f.active, email: f.email || null, ...extra };
        if (f.pin) b.pin = f.pin;
        if (f.password) b.password = f.password;
        await api('PATCH', `/staff/${u.id}`, b);
      }
      onSaved();
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Modal title={isNew ? 'Add staff' : u.name} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>Name<input id="s-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="grid2">
          <label>Staff code{isNew ? '' : ' (fixed)'}<input id="s-code" required disabled={!isNew} value={f.staffCode} onChange={(e) => setF({ ...f, staffCode: e.target.value })} /></label>
          <label>{isNew ? 'PIN (4–6 digits)' : 'New PIN (leave blank to keep)'}<input id="s-pin" inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
        </div>
        <label>Role
          <select id="s-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="CASHIER">Cashier</option><option value="MANAGER">Manager</option><option value="ADMIN">Admin</option>
          </select>
        </label>
        <p className="muted small">{ROLE_HELP[f.role]}</p>
        {backOffice && (
          <div className="grid2">
            <label>Back-office email<input id="s-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label>{isNew ? 'Password (10+ characters)' : 'New password (blank keeps it)'}<input id="s-pass" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          </div>
        )}
        {!isNew && <label className="check"><input id="s-active" type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (untick when someone leaves)</label>}
        <Err msg={err} />
        <div className="row">
          {!isNew && u.lockedUntil && <button type="button" onClick={() => save({ unlock: true })}>Unlock account</button>}
          {!isNew && u.totpEnabled && <button type="button" onClick={() => save({ resetTotp: true })}>Reset 2-step sign-in</button>}
          {!isNew && <button type="button" className="ghost" onClick={async () => setClock(await api('GET', `/staff/${u.id}/clock`))}>Clock-in history</button>}
          <span className="spacer" />
          <button className="primary" disabled={isNew && (f.pin.length < 4 || (backOffice && (!f.email || f.password.length < 10)))}>Save</button>
        </div>
      </form>
      {clock && (
        <table className="table">
          <thead><tr><th>In</th><th>Out</th><th className="r">Hours</th></tr></thead>
          <tbody>{clock.map((c) => <tr key={c.id}><td>{dt(c.clockIn)}</td><td>{dt(c.clockOut)}</td><td className="r">{c.clockOut ? ((+new Date(c.clockOut) - +new Date(c.clockIn)) / 3.6e6).toFixed(2) : '—'}</td></tr>)}</tbody>
        </table>
      )}
    </Modal>
  );
}

function Devices() {
  const list = useLoad(() => api('GET', '/devices'));
  const [name, setName] = useState('');
  const [shown, setShown] = useState<{ id: string; name: string; deviceKey: string } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; name: string; action: 'newKey' | 'delete' } | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setErr('');
    try { await f(); } catch (e) { setErr((e as Error).message); }
  };
  const show = (k: { id: string; name: string; deviceKey: string }) => { setShown(k); setCopied(false); };
  return (
    <section className="panel">
      <h2>Tills</h2>
      <p className="muted small">Staff can only sign in with a PIN on a registered till. Register a till, then type its key into the till's setup screen. You can view a till's key again here at any time.</p>
      <Err msg={err} />
      {shown && (
        <div className="warn">
          Key for <strong>{shown.name}</strong>: <code className="key">{shown.deviceKey}</code>{' '}
          <button className="ghost small" onClick={async () => { try { await navigator.clipboard.writeText(shown.deviceKey); setCopied(true); } catch { /* copy not allowed */ } }}>{copied ? 'Copied' : 'Copy'}</button>{' '}
          <button className="ghost small" onClick={() => setShown(null)}>Hide</button>
          <br /><span className="small">Keep it private: anyone with this key and a staff PIN can use the till.</span>
        </div>
      )}
      {confirm && (
        <div className="warn">
          {confirm.action === 'newKey'
            ? <>Replace the key for <strong>{confirm.name}</strong>? The old key stops working straight away, so the till will ask for the new one.</>
            : <>Delete <strong>{confirm.name}</strong>? It can no longer be used. Its past shifts and sales stay in your reports.</>}
          <div className="row">
            <button className="ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="danger" onClick={() => run(async () => {
              if (confirm.action === 'newKey') show(await api('POST', `/devices/${confirm.id}/new-key`));
              else { await api('DELETE', `/devices/${confirm.id}`); if (shown?.id === confirm.id) setShown(null); }
              setConfirm(null);
              list.reload();
            })}>{confirm.action === 'newKey' ? 'Replace key' : 'Delete till'}</button>
          </div>
        </div>
      )}
      <div className="scroll">
        <table className="table">
          <thead><tr><th>Till</th><th>Registered</th><th>Last used</th><th></th></tr></thead>
          <tbody>
            {list.data?.map((dv: any) => (
              <tr key={dv.id} className={dv.active ? '' : 'faded'}>
                <td>{dv.name}{!dv.active && <small className="muted"> (revoked)</small>}</td><td>{d(dv.createdAt)}</td><td>{dt(dv.lastSeenAt)}</td>
                <td className="r">
                  <div className="row end" style={{ margin: 0 }}>
                    {dv.keyViewable
                      ? <button onClick={() => run(async () => show(await api('GET', `/devices/${dv.id}/key`)))}>Show key</button>
                      : <span className="muted small" title="Registered before keys could be viewed">Key hidden</span>}
                    <button onClick={() => { setErr(''); setConfirm({ id: dv.id, name: dv.name, action: 'newKey' }); }}>New key</button>
                    <button onClick={() => run(async () => { await api('PATCH', `/devices/${dv.id}`, { active: !dv.active }); list.reload(); })}>{dv.active ? 'Revoke' : 'Re-activate'}</button>
                    <button className="danger" onClick={() => { setErr(''); setConfirm({ id: dv.id, name: dv.name, action: 'delete' }); }}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}
            {list.data && !list.data.length && <tr><td colSpan={4} className="muted">No tills yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { show(await api('POST', '/devices', { name })); setName(''); list.reload(); }); }}>
        <input id="till-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Counter 2" />
        <button disabled={!name.trim()}>Register till</button>
      </form>
    </section>
  );
}
