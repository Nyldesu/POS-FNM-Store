'use client';

import { useEffect, useState } from 'react';
import { api, d, dt, money, session } from '@/lib/api';
import { Err, Modal, Shell, useLoad } from '@/lib/ui';

const TYPE: Record<string, string> = { EARN: 'Earned', BONUS: 'Bonus', REDEEM: 'Redeemed', REFUND_REVERSE: 'Refund: earned taken back', REFUND_RESTORE: 'Refund: points returned', ADJUST: 'Adjustment', EXPIRE: 'Expired', MERGE: 'Merged' };

export default function Members() {
  const [q, setQ] = useState('');
  const [deletion, setDeletion] = useState(false);
  useEffect(() => { setDeletion(new URLSearchParams(location.search).get('deletion') === '1'); }, []);
  const list = useLoad(() => api('GET', `/members?q=${encodeURIComponent(q)}${deletion ? '&deletion=1' : ''}`), [q, deletion]);
  const [open, setOpen] = useState<string | null>(null);
  const isAdmin = session.user?.role === 'ADMIN';
  return (
    <Shell title="Members" actions={isAdmin && <button onClick={async () => { const r = await api('POST', '/members/jobs/expire-points'); alertBox(`Expired ${r.points} points for ${r.members} members.`); }}>Run points expiry now</button>}>
      <div className="row">
        <input id="member-q" placeholder="Search name, phone or member no." value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input id="deletion-only" type="checkbox" checked={deletion} onChange={(e) => setDeletion(e.target.checked)} /> Deletion requests only</label>
      </div>
      <p id="alert" className="ok" hidden />
      <Err msg={list.error} />
      <div className="scroll">
        <table className="table">
          <thead><tr><th>Member</th><th>Phone</th><th>Joined</th><th className="r">Points</th><th className="r">Total spend</th><th></th></tr></thead>
          <tbody>
            {list.data?.map((m: any) => (
              <tr key={m.id} className={'click' + (m.active ? '' : ' faded')} onClick={() => setOpen(m.id)}>
                <td>{m.name} <small className="muted">{m.memberNo}</small></td><td>{m.phone ?? '—'}</td><td>{d(m.createdAt)}</td>
                <td className="r">{m.balance}</td><td className="r">{money(m.totalSpendCents)}</td>
                <td>{m.deletionRequestedAt && m.active && <span className="tag bad">deletion requested</span>}{!m.active && <span className="tag">closed</span>}</td>
              </tr>
            ))}
            {list.data && !list.data.length && <tr><td colSpan={6} className="muted">No members found.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && <Detail id={open} isAdmin={isAdmin} onClose={() => { setOpen(null); list.reload(); }} />}
    </Shell>
  );
}

function alertBox(msg: string) {
  const el = document.getElementById('alert');
  if (el) { el.textContent = msg; el.hidden = false; }
}

function Detail({ id, isAdmin, onClose }: { id: string; isAdmin: boolean; onClose: () => void }) {
  const m = useLoad(() => api('GET', `/members/${id}`), [id]);
  const ledger = useLoad(() => api('GET', `/members/${id}/ledger`), [id]);
  const [mode, setMode] = useState<null | 'edit' | 'adjust' | 'merge' | 'anonymise'>(null);
  const [err, setErr] = useState('');
  const run = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); setMode(null); m.reload(); ledger.reload(); } catch (e) { setErr((e as Error).message); } };
  const x = m.data;
  return (
    <Modal title={x ? `${x.name} · ${x.memberNo}` : 'Member'} onClose={onClose}>
      <Err msg={m.error || err} />
      {x && !mode && (
        <>
          <ul className="plain">
            <li><span>Points</span><strong>{x.balance}</strong></li>
            {x.expiringIn30Days > 0 && <li><span>Expiring in 30 days</span><strong>{x.expiringIn30Days}</strong></li>}
            <li><span>Phone</span><span>{x.phone ?? '—'}</span></li>
            <li><span>Email</span><span>{x.email ?? '—'}</span></li>
            <li><span>Birthday</span><span>{x.birthday ?? '—'}</span></li>
            <li><span>Marketing consent</span><span>{x.marketingConsent ? 'Yes' : 'No'}</span></li>
            <li><span>Visits / total spend</span><span>{x.visits} · {money(x.totalSpendCents)}</span></li>
            {x.deletionRequestedAt && <li><span className="bad">Asked to be deleted</span><span>{dt(x.deletionRequestedAt)}</span></li>}
          </ul>
          <div className="row">
            <button onClick={() => setMode('edit')}>Edit</button>
            {isAdmin && <button onClick={() => setMode('adjust')}>Adjust points</button>}
            {isAdmin && <button onClick={() => setMode('merge')}>Merge duplicate…</button>}
            {isAdmin && x.active && <button className="danger" onClick={() => setMode('anonymise')}>Delete personal data…</button>}
          </div>
          <h3>Points history</h3>
          <table className="table">
            <thead><tr><th>When</th><th>Type</th><th className="r">Points</th><th>Note</th></tr></thead>
            <tbody>{ledger.data?.map((l: any) => <tr key={l.id}><td>{dt(l.createdAt)}</td><td>{TYPE[l.type]}</td><td className="r">{l.points > 0 ? '+' : ''}{l.points}</td><td className="small">{l.reason}{l.expiresAt && l.points > 0 ? ` (expires ${d(l.expiresAt)})` : ''}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {x && mode === 'edit' && <EditForm x={x} onCancel={() => setMode(null)} onSave={(b) => run(() => api('PATCH', `/members/${id}`, b))} />}
      {x && mode === 'adjust' && <AdjustForm onCancel={() => setMode(null)} onSave={(b) => run(() => api('POST', `/members/${id}/adjust`, b))} />}
      {x && mode === 'merge' && <MergeForm self={id} onCancel={() => setMode(null)} onSave={(into) => run(() => api('POST', `/members/${id}/merge`, { intoMemberId: into }))} />}
      {x && mode === 'anonymise' && (
        <div>
          <p className="warn">This removes {x.name}'s name, phone, email and birthday and closes the membership. Their {x.balance} points are lost. Purchase totals stay in your sales records. This cannot be undone.</p>
          <div className="row end">
            <button className="ghost" onClick={() => setMode(null)}>Cancel</button>
            <button className="danger" onClick={() => run(() => api('POST', `/members/${id}/anonymise`))}>Delete personal data</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function EditForm({ x, onCancel, onSave }: { x: any; onCancel: () => void; onSave: (b: object) => void }) {
  const [f, setF] = useState({ name: x.name, phone: x.phone ?? '', email: x.email ?? '', birthday: x.birthday ?? '', marketingConsent: x.marketingConsent, active: x.active });
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...f, email: f.email || null, birthday: f.birthday || null }); }}>
      <label>Name<input id="m-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>Phone<input id="m-phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      <label>Email<input id="m-email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label>Birthday<input id="m-bday" type="date" value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} /></label>
      <label className="check"><input id="m-consent" type="checkbox" checked={f.marketingConsent} onChange={(e) => setF({ ...f, marketingConsent: e.target.checked })} /> Agreed to marketing</label>
      <label className="check"><input id="m-active" type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
      <div className="row end"><button type="button" className="ghost" onClick={onCancel}>Cancel</button><button className="primary">Save</button></div>
    </form>
  );
}

function AdjustForm({ onCancel, onSave }: { onCancel: () => void; onSave: (b: object) => void }) {
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ points: Number(points), reason }); }}>
      <label>Points (use − to remove)<input id="adj-points" value={points} onChange={(e) => setPoints(e.target.value.replace(/[^\d-]/g, ''))} /></label>
      <label>Reason (kept in the audit log)<input id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Goodwill for late order" /></label>
      <div className="row end"><button type="button" className="ghost" onClick={onCancel}>Cancel</button><button className="primary" disabled={!Number(points) || reason.length < 3}>Save</button></div>
    </form>
  );
}

function MergeForm({ self, onCancel, onSave }: { self: string; onCancel: () => void; onSave: (into: string) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  return (
    <div>
      <p className="muted">Moves this member's points and purchases into the account you pick, then closes this one.</p>
      <form className="row" onSubmit={async (e) => { e.preventDefault(); setRows((await api('GET', `/members?q=${encodeURIComponent(q)}`)).filter((r: any) => r.id !== self && r.active)); }}>
        <input id="merge-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find the account to keep" />
        <button>Search</button>
      </form>
      <ul className="plain">{rows.map((r) => <li key={r.id}><span>{r.name} <small className="muted">{r.memberNo} · {r.phone}</small></span><button className="primary" onClick={() => onSave(r.id)}>Merge into this</button></li>)}</ul>
      <div className="row end"><button className="ghost" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
