import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, device, setToken } from './api';
import { Sell } from './Sell';
import { Settings, ShiftSummary, Staff } from './types';
import { Keypad, useToast } from './ui';
import { money, toCents } from './format';

/** Screens: register till → PIN login → open shift → sell. */
export function App() {
  const [hasDevice, setHasDevice] = useState(!!device.key);
  const [staff, setStaff] = useState<Staff | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [shift, setShift] = useState<ShiftSummary | null | undefined>(undefined);

  const logout = useCallback(() => {
    setToken(null);
    setStaff(null);
  }, []);

  useEffect(() => {
    if (!staff) return;
    api<Settings>('GET', '/settings').then(setSettings);
    api<ShiftSummary | null>('GET', '/shifts/current').then(setShift);
  }, [staff]);

  // Lock the till after a period without touches or key presses
  useEffect(() => {
    if (!staff || !settings) return;
    let t = window.setTimeout(logout, settings.store.idleLockSeconds * 1000);
    const reset = () => { clearTimeout(t); t = window.setTimeout(logout, settings.store.idleLockSeconds * 1000); };
    const evs = ['pointerdown', 'keydown'];
    evs.forEach((e) => window.addEventListener(e, reset));
    return () => { clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, reset)); };
  }, [staff, settings, logout]);

  if (!hasDevice) return <Setup onDone={() => setHasDevice(true)} />;
  if (!staff) return <Login onLogin={setStaff} onReset={() => { device.key = null; setHasDevice(false); }} />;
  if (!settings || shift === undefined) return <div className="center muted">Loading…</div>;
  if (!shift) return <OpenShift staff={staff} onOpen={setShift} onLogout={logout} />;
  return <Sell staff={staff} settings={settings} shift={shift} setShift={setShift} onLogout={logout} />;
}

function Setup({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState('');
  return (
    <div className="center">
      <form className="card narrow" onSubmit={(e) => { e.preventDefault(); device.key = key.trim(); onDone(); }}>
        <h1>Set up this till</h1>
        <p className="muted">An admin registers the till in the back office (Settings → Tills) and gets a one-time device key. Enter it here.</p>
        <label>Device key<input id="device-key" value={key} onChange={(e) => setKey(e.target.value)} autoFocus /></label>
        <button className="primary big" disabled={key.trim().length < 8}>Save</button>
      </form>
    </div>
  );
}

function Login({ onLogin, onReset }: { onLogin: (s: Staff) => void; onReset: () => void }) {
  const [staffCode, setCode] = useState(() => { try { return localStorage.getItem('pos.lastStaff') ?? ''; } catch { return ''; } });
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const toast = useToast();

  const submit = async () => {
    if (!staffCode || pin.length < 4) return;
    setBusy(true);
    try {
      const r = await api('POST', '/auth/staff/pin', { staffCode: staffCode.toUpperCase(), pin });
      setToken(r.token);
      setDeviceName(r.device.name);
      try { localStorage.setItem('pos.lastStaff', staffCode.toUpperCase()); } catch { /* ignore */ }
      onLogin(r.user);
    } catch (e) {
      setPin('');
      if (e instanceof ApiError && e.code === 'NO_DEVICE') {
        toast('This till is not registered, or its key was revoked.');
        onReset();
      } else toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (pin.length === 6) submit(); }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="center">
      <form className="card narrow" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h1>Sign in{deviceName && ` · ${deviceName}`}</h1>
        <label>Staff code<input id="staff-code" value={staffCode} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoFocus={!staffCode} /></label>
        <label>PIN<input id="staff-pin" className="pin" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={6} autoFocus={!!staffCode} /></label>
        <Keypad value={pin} onChange={setPin} max={6} />
        <button className="primary big" disabled={busy || !staffCode || pin.length < 4}>Sign in</button>
      </form>
    </div>
  );
}

function OpenShift({ staff, onOpen, onLogout }: { staff: Staff; onOpen: (s: ShiftSummary) => void; onLogout: () => void }) {
  const [float, setFloat] = useState('100');
  const toast = useToast();
  const cents = toCents(float);
  return (
    <div className="center">
      <form className="card narrow" onSubmit={async (e) => {
        e.preventDefault();
        try { onOpen(await api('POST', '/shifts/open', { openingFloatCents: cents })); } catch (err) { toast((err as Error).message); }
      }}>
        <h1>Open shift</h1>
        <p className="muted">Hi {staff.name}. Count the cash in the drawer before you start.</p>
        <label>Starting float (S$)<input id="float" value={float} onChange={(e) => setFloat(e.target.value)} inputMode="decimal" /></label>
        <Keypad value={float} onChange={setFloat} dot max={8} />
        <button className="primary big" disabled={Number.isNaN(cents)}>Open shift with {Number.isNaN(cents) ? '…' : money(cents)}</button>
        <button type="button" className="ghost" onClick={onLogout}>Sign out</button>
      </form>
    </div>
  );
}
