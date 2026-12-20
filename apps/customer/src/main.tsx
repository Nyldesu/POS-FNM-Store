import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

// ---------- API ----------

const BASE = import.meta.env.VITE_API_URL ?? '/api';
const KEY = 'member.token';
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const save = (t: string | null) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* ignore */ } };

async function api<T = any>(method: string, path: string, body?: unknown, token = saved()): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401 && token) { save(null); location.reload(); }
  if (!res.ok) throw new Error(data?.message ?? 'Something went wrong');
  return data;
}

const money = (c: number) => '₱' + (c / 100).toFixed(2);
const date = (s: string) => new Date(s).toLocaleDateString('en-PH', { day: 'numeric', month: 'short', year: 'numeric' });
const TYPE: Record<string, string> = {
  EARN: 'Earned', BONUS: 'Bonus', REDEEM: 'Used', REFUND_REVERSE: 'Refund (earned points removed)',
  REFUND_RESTORE: 'Refund (points returned)', ADJUST: 'Adjustment', EXPIRE: 'Expired', MERGE: 'Merged',
};

interface Me {
  id: string; memberNo: string; name: string; phone: string; email: string | null; marketingConsent: boolean;
  balance: number; expiringIn30Days: number; birthdayMonth: boolean; qrCode: string; createdAt: string;
}

// ---------- Screens ----------

function Login({ onIn }: { onIn: () => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); } };
  return (
    <main className="login">
      <h1>My membership</h1>
      <p>Check your points, show your member QR code at the counter, and see your receipts.</p>
      {!sent ? (
        <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api('POST', '/auth/customer/otp', { phone }); setSent(true); }); }}>
          <label>Mobile number<input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" placeholder="0917 123 4567" autoFocus /></label>
          <button disabled={busy || phone.replace(/\D/g, '').length < 10}>Send me a code</button>
          <p className="small">Not a member yet? Sign up at the counter on your next visit.</p>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api('POST', '/auth/customer/verify', { phone, code }); save(r.token); onIn(); }); }}>
          <p>If {phone} is a member's number, we've sent a 6-digit code to it.</p>
          <label>Code<input id="code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus /></label>
          <button disabled={busy || code.length !== 6}>Sign in</button>
          <button type="button" className="link" onClick={() => { setSent(false); setCode(''); }}>Use a different number</button>
        </form>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </main>
  );
}

function Card({ me }: { me: Me }) {
  const [qr, setQr] = useState('');
  useEffect(() => { QRCode.toDataURL(me.qrCode, { margin: 1, width: 360 }).then(setQr); }, [me.qrCode]);
  return (
    <section className="card">
      <div className="top">
        <div><div className="label">Member</div><strong>{me.name}</strong><div className="small">{me.memberNo}</div></div>
        <div className="pts"><span>{me.balance.toLocaleString()}</span> points</div>
      </div>
      {qr && <img className="qr" src={qr} alt={`Member QR code for ${me.memberNo}`} />}
      <p className="small">Show this at the counter to collect or use points. It changes every day.</p>
      {me.birthdayMonth && <p className="note">Happy birthday month! You earn bonus points on purchases this month.</p>}
      {me.expiringIn30Days > 0 && <p className="note warn">{me.expiringIn30Days} points expire within 30 days.</p>}
    </section>
  );
}

function Points() {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { api('GET', '/me/points').then(setRows); }, []);
  if (!rows) return <p className="small">Loading…</p>;
  return (
    <ul className="rows">
      {rows.map((r) => (
        <li key={r.id}>
          <div><strong>{TYPE[r.type] ?? r.type}</strong><div className="small">{date(r.createdAt)}{r.reason ? ` · ${r.reason}` : ''}{r.points > 0 && r.expiresAt ? ` · expires ${date(r.expiresAt)}` : ''}</div></div>
          <span className={r.points < 0 ? 'neg' : 'pos'}>{r.points > 0 ? '+' : ''}{r.points}</span>
        </li>
      ))}
      {!rows.length && <li className="small">No points activity yet.</li>}
    </ul>
  );
}

function Receipts() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [open, setOpen] = useState<any>(null);
  useEffect(() => { api('GET', '/me/receipts').then(setRows); }, []);
  if (open) {
    return (
      <section className="receipt">
        <button className="link" onClick={() => setOpen(null)}>← All receipts</button>
        <h3>Receipt {open.receiptNo}</h3>
        <p className="small">{new Date(open.createdAt).toLocaleString('en-PH')}</p>
        <ul className="rows">
          {open.lines.map((l: any) => <li key={l.id}><span>{l.qty} × {l.name}{l.refundedQty ? ` (${l.refundedQty} refunded)` : ''}</span><span>{money(l.lineTotalCents + l.pointsDiscountCents)}</span></li>)}
          {open.discountCents > 0 && <li><span>Discounts</span><span>−{money(open.discountCents)}</span></li>}
          {open.pointsDiscountCents > 0 && <li><span>Points used ({open.pointsRedeemed})</span><span>−{money(open.pointsDiscountCents)}</span></li>}
          <li className="b"><span>Total</span><span>{money(open.totalCents)}</span></li>
          {open.taxCents > 0 && <li><span className="small">Tax included</span><span className="small">{money(open.taxCents)}</span></li>}
          <li><span>Points earned</span><span>+{open.pointsEarned}</span></li>
        </ul>
      </section>
    );
  }
  if (!rows) return <p className="small">Loading…</p>;
  return (
    <ul className="rows click">
      {rows.map((r) => (
        <li key={r.id} onClick={async () => setOpen(await api('GET', `/me/receipts/${r.id}`))}>
          <div><strong>{money(r.totalCents)}</strong><div className="small">{date(r.createdAt)} · {r.receiptNo}{r.status !== 'COMPLETED' ? ` · ${r.status.replace('_', ' ').toLowerCase()}` : ''}</div></div>
          <span className="pos">+{r.pointsEarned} pts</span>
        </li>
      ))}
      {!rows.length && <li className="small">No purchases yet.</li>}
    </ul>
  );
}

function Profile({ me, onChange }: { me: Me; onChange: () => void }) {
  const [f, setF] = useState({ name: me.name, email: me.email ?? '', marketingConsent: me.marketingConsent });
  const [msg, setMsg] = useState('');
  const [exportUrl, setExportUrl] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <section>
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { await api('PATCH', '/me', { name: f.name, email: f.email || null, marketingConsent: f.marketingConsent }); setMsg('Saved'); onChange(); } catch (err) { setMsg((err as Error).message); }
      }}>
        <label>Name<input id="p-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Email<input id="p-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <p className="small">Mobile: {me.phone} (ask at the counter to change it)</p>
        <label className="check"><input id="p-consent" type="checkbox" checked={f.marketingConsent} onChange={(e) => setF({ ...f, marketingConsent: e.target.checked })} /> Send me promotions and member offers</label>
        <button>Save</button>
        {msg && <p className="small" role="status">{msg}</p>}
      </form>

      <h3>Your data</h3>
      <p className="small">Download a copy of everything we keep about you, or ask us to delete your membership.</p>
      <div className="btns">
        <button className="secondary" onClick={async () => {
          const data = await api('GET', '/me/export');
          setExportUrl(URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })));
        }}>Prepare my data</button>
        {exportUrl && <a className="btn" href={exportUrl} download="my-membership-data.json">Download file</a>}
      </div>
      {!confirmDelete ? (
        <button className="danger" onClick={() => setConfirmDelete(true)}>Delete my membership…</button>
      ) : (
        <div className="note warn">
          <p>Your points ({me.balance}) will be lost and your details removed. The store will confirm with you.</p>
          <div className="btns">
            <button className="danger" onClick={async () => { const r = await api('POST', '/me/delete-request'); setMsg(r.message); setConfirmDelete(false); }}>Yes, request deletion</button>
            <button className="secondary" onClick={() => setConfirmDelete(false)}>Keep my membership</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Home({ onOut }: { onOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<'card' | 'points' | 'receipts' | 'profile'>('card');
  const load = () => api<Me>('GET', '/me').then(setMe);
  useEffect(() => { load(); }, []);
  if (!me) return <main><p className="small">Loading…</p></main>;
  return (
    <main>
      <header><h1>Hi, {me.name.split(' ')[0]}</h1><button className="link" onClick={onOut}>Sign out</button></header>
      <nav>
        {(['card', 'points', 'receipts', 'profile'] as const).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{{ card: 'Card', points: 'Points', receipts: 'Receipts', profile: 'Profile' }[t]}</button>
        ))}
      </nav>
      {tab === 'card' && <Card me={me} />}
      {tab === 'points' && <Points />}
      {tab === 'receipts' && <Receipts />}
      {tab === 'profile' && <Profile me={me} onChange={load} />}
    </main>
  );
}

function App() {
  const [inn, setIn] = useState(!!saved());
  return inn ? <Home onOut={() => { save(null); setIn(false); }} /> : <Login onIn={() => setIn(true)} />;
}

createRoot(document.getElementById('root')!).render(<App />);
