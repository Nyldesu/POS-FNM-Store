'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Err, Shell, useLoad } from '@/lib/ui';

/** Turns on two-factor sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). */
export default function Security() {
  const me = useLoad(() => api('GET', '/auth/staff/me'));
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const on = me.data?.totpEnabled || done;
  return (
    <Shell title="Two-factor sign-in">
      <section className="panel narrow">
        {on ? (
          <p className="ok">Two-factor sign-in is on. You'll be asked for a code from your authenticator app each time you sign in.</p>
        ) : !setup ? (
          <>
            <p className="warn">Back-office accounts can change prices, staff and points, so protect yours with a second step.</p>
            <button className="primary" onClick={async () => { try { setSetup(await api('POST', '/auth/staff/totp/setup')); } catch (e) { setErr((e as Error).message); } }}>Set up now</button>
          </>
        ) : (
          <form onSubmit={async (e) => {
            e.preventDefault();
            try { await api('POST', '/auth/staff/totp/enable', { code }); setDone(true); } catch (e2) { setErr((e2 as Error).message); }
          }}>
            <ol>
              <li>Open your authenticator app and add an account.</li>
              <li>Choose to enter a setup key and type: <code className="key">{setup.secret}</code></li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <label>Code<input id="totp-code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></label>
            <button className="primary" disabled={code.length !== 6}>Turn on</button>
          </form>
        )}
        <Err msg={err || me.error} />
      </section>
    </Shell>
  );
}
