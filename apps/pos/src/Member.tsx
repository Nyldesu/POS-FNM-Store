import { useState } from 'react';
import { api, ApiError } from './api';
import { money } from './format';
import { Cart, Member, Quote, Settings } from './types';
import { Modal, useToast } from './ui';

/** Member box in the cart: find or register a member, verify them, and use points. */
export function MemberPanel({ cart, setCart, settings, quote }: { cart: Cart; setCart: (f: (c: Cart) => Cart) => void; settings: Settings; quote: Quote | null }) {
  const [open, setOpen] = useState<null | 'find' | 'points'>(null);
  const m = cart.member;
  if (!settings.loyalty.enabled && !m) return null;
  return (
    <div className="member">
      {m ? (
        <>
          <div>
            <strong>{m.name}</strong> <small className="muted">{m.memberNo}</small>
            <div className="muted">{m.balance} points{m.balance ? ` (${money(Math.floor((m.balance * 100) / settings.loyalty.pointsPerDollarOff))})` : ''}{m.birthdayMonth && ' · birthday month 🎂'}</div>
            {m.expiringIn30Days > 0 && <div className="warn small">{m.expiringIn30Days} points expire within 30 days</div>}
          </div>
          <div className="row">
            <button onClick={() => setOpen('points')} disabled={m.balance < settings.loyalty.minRedeemPoints}>
              {cart.redeemPoints ? `Using ${quote?.pointsRedeemed ?? cart.redeemPoints} pts` : 'Use points'}
            </button>
            <button className="ghost" onClick={() => setCart((c) => ({ ...c, member: undefined, redeemPoints: undefined, redeemToken: undefined }))}>Remove</button>
          </div>
        </>
      ) : (
        <button className="wide" onClick={() => setOpen('find')}>+ Add member (phone, name or scan QR)</button>
      )}
      {open === 'find' && <FindMember onClose={() => setOpen(null)} onPick={(mem) => { setCart((c) => ({ ...c, member: mem, redeemPoints: undefined, redeemToken: undefined })); setOpen(null); }} />}
      {open === 'points' && m && (
        <UsePoints
          member={m} cart={cart} settings={settings} quote={quote}
          onClose={() => setOpen(null)}
          onApply={(points, token) => { setCart((c) => ({ ...c, redeemPoints: points || undefined, redeemToken: token ?? c.redeemToken })); setOpen(null); }}
        />
      )}
    </div>
  );
}

function FindMember({ onClose, onPick }: { onClose: () => void; onPick: (m: Member) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Member[] | null>(null);
  const [registering, setRegistering] = useState(false);
  const toast = useToast();
  const find = async () => {
    try { setRows(await api('GET', `/members/search?q=${encodeURIComponent(q)}`)); } catch (e) { toast((e as Error).message); }
  };
  if (registering) return <Register initialPhone={/^\+?\d[\d ]{6,}$/.test(q) ? q : ''} onClose={onClose} onDone={onPick} />;
  return (
    <Modal title="Find member" onClose={onClose}>
      <form className="row" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <input id="member-search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mobile, last 4 digits, member no. or name" />
        <button className="primary" disabled={q.trim().length < 2}>Search</button>
      </form>
      <p className="muted small">To scan a member's QR code, close this and scan it into the main search box.</p>
      <ul className="list">
        {rows?.map((m) => (
          <li key={m.id}>
            <span><strong>{m.name}</strong> <small className="muted">{m.memberNo} · {m.phone} · {m.balance} pts</small></span>
            <button className="primary" onClick={() => onPick(m)}>Add</button>
          </li>
        ))}
        {rows && !rows.length && <li className="muted">No member found.</li>}
      </ul>
      <button className="wide" onClick={() => setRegistering(true)}>Register new member</button>
    </Modal>
  );
}

function Register({ initialPhone, onClose, onDone }: { initialPhone: string; onClose: () => void; onDone: (m: Member) => void }) {
  const [f, setF] = useState({ name: '', phone: initialPhone, email: '', birthday: '', marketingConsent: false });
  const toast = useToast();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Modal title="Register member" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { onDone(await api('POST', '/members', f)); toast('Member registered', 'ok'); } catch (err) {
          if (err instanceof ApiError && err.code === 'DUPLICATE') toast('This number is already a member. Search for it instead.');
          else toast((err as Error).message);
        }
      }}>
        <label>Name<input id="reg-name" autoFocus required value={f.name} onChange={set('name')} /></label>
        <label>Mobile<input id="reg-phone" required value={f.phone} onChange={set('phone')} inputMode="tel" placeholder="0917 123 4567" /></label>
        <label>Email (optional)<input id="reg-email" type="email" value={f.email} onChange={set('email')} /></label>
        <label>Birthday (optional, for birthday points)<input id="reg-birthday" type="date" value={f.birthday} onChange={set('birthday')} /></label>
        <label className="check"><input id="reg-consent" type="checkbox" checked={f.marketingConsent} onChange={set('marketingConsent')} /> Customer agrees to receive promotions by SMS, WhatsApp or email</label>
        <p className="muted small">Ask the customer for consent; don't tick it for them. Their details are used for their membership and points.</p>
        <div className="row end"><button className="primary">Register</button></div>
      </form>
    </Modal>
  );
}

function UsePoints({ member, cart, settings, quote, onClose, onApply }: {
  member: Member; cart: Cart; settings: Settings; quote: Quote | null;
  onClose: () => void; onApply: (points: number, token?: string) => void;
}) {
  const toast = useToast();
  const { pointsPerDollarOff, minRedeemPoints, maxRedeemPercent } = settings.loyalty;
  const billCap = quote ? Math.floor(((quote.totalCents + quote.pointsDiscountCents) * maxRedeemPercent) / 100) : 0;
  const maxPts = Math.min(member.balance, Math.floor((billCap * pointsPerDollarOff) / 100));
  const [points, setPoints] = useState(String(cart.redeemPoints ?? maxPts));
  const [token, setToken] = useState(cart.redeemToken);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const n = Number(points) || 0;
  return (
    <Modal title="Use points" onClose={onClose}>
      <p>{member.balance} points available. {pointsPerDollarOff} points = $1 off, up to {maxRedeemPercent}% of the bill (max {maxPts} points here).</p>
      <label>Points to use<input id="redeem-points" value={points} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></label>
      <p className="muted">= {money(Math.floor((n * 100) / pointsPerDollarOff))} off{n && n < minRedeemPoints ? ` · minimum ${minRedeemPoints}` : ''}</p>
      {!token && (
        <div className="verify">
          <p className="warn small">Confirm it's the member: scan their QR code in the main search box, or send a code to their phone.</p>
          {!sent ? (
            <button onClick={async () => { try { await api('POST', `/members/${member.id}/redeem-code`); setSent(true); } catch (e) { toast((e as Error).message); } }}>Send code to {member.phone}</button>
          ) : (
            <form className="row" onSubmit={async (e) => {
              e.preventDefault();
              try { setToken((await api('POST', `/members/${member.id}/redeem-verify`, { code })).redeemToken); toast('Verified', 'ok'); } catch (err) { toast((err as Error).message); }
            }}>
              <input id="redeem-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} maxLength={6} inputMode="numeric" placeholder="6-digit code" autoFocus />
              <button disabled={code.length !== 6}>Verify</button>
            </form>
          )}
        </div>
      )}
      <div className="row end">
        <button className="ghost" onClick={() => onApply(0)}>Don't use points</button>
        <button className="primary" disabled={!token || n < minRedeemPoints || n > member.balance} onClick={() => onApply(Math.min(n, maxPts), token)}>Apply</button>
      </div>
    </Modal>
  );
}
