'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, session } from '@/lib/api';
import { Err } from '@/lib/ui';

export default function Login() {
  const router = useRouter();
  const [f, setF] = useState({ email: '', password: '', totp: '' });
  const [needTotp, setNeedTotp] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="loginpage">
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr('');
        try {
          const r = await api('POST', '/auth/staff/login', { email: f.email, password: f.password, totp: needTotp ? f.totp : undefined });
          if (r.totpRequired) { setNeedTotp(true); return; }
          session.token = r.token;
          session.user = { name: r.user.name, role: r.user.role };
          router.replace(r.totpEnabled ? '/' : '/security');
        } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
      }}>
        <h1>Back office</h1>
        <p className="muted">For managers and admins. Cashiers sign in at the till with their PIN.</p>
        {!needTotp ? (
          <>
            <label>Email<input id="email" type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoFocus /></label>
            <label>Password<input id="password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          </>
        ) : (
          <label>Code from your authenticator app<input id="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.totp} onChange={(e) => setF({ ...f, totp: e.target.value.replace(/\D/g, '') })} autoFocus /></label>
        )}
        <button className="primary" disabled={busy}>Sign in</button>
        <Err msg={err} />
      </form>
    </div>
  );
}
