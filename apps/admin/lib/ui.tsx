'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { session } from './api';

const NAV: { href: string; label: string; admin?: boolean }[] = [
  { href: '/', label: 'Today' },
  { href: '/reports', label: 'Reports' },
  { href: '/products', label: 'Products', admin: true },
  { href: '/inventory', label: 'Inventory' },
  { href: '/members', label: 'Members' },
  { href: '/shifts', label: 'Shifts' },
  { href: '/staff', label: 'Staff', admin: true },
  { href: '/settings', label: 'Settings', admin: true },
  { href: '/audit', label: 'Audit log', admin: true },
];

/** Page frame with navigation. Sends signed-out visitors to the sign-in page. */
export function Shell({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<ReturnType<() => typeof session.user>>(null);
  useEffect(() => {
    if (!session.token) router.replace('/login');
    else setUser(session.user);
  }, [router]);
  if (!user) return null;
  const isAdmin = user.role === 'ADMIN';
  return (
    <div className="shell">
      <aside>
        <div className="brand">Hello, {user.name}</div>
        <nav>
          {NAV.filter((n) => isAdmin || !n.admin).map((n) => (
            <Link key={n.href} href={n.href} className={(path.replace(/\/+$/, '') || '/') === n.href ? 'on' : ''}>{n.label}</Link>
          ))}
        </nav>
        <div className="me">
          <div>{user.name}</div>
          <div className="muted small">{user.role.toLowerCase()}</div>
          <Link href="/security" className="small">Two-factor sign-in</Link>
          <button className="ghost small" onClick={() => { session.token = null; session.user = null; router.replace('/login'); }}>Sign out</button>
        </div>
      </aside>
      <main>
        <header className="pagehead"><h1>{title}</h1><div className="actions">{actions}</div></header>
        {children}
      </main>
    </div>
  );
}

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => {
    setError('');
    return fn().then(setData).catch((e) => setError(e.message));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  return { data, error, reload, setData };
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <header><h2>{title}</h2><button className="ghost" onClick={onClose} aria-label="Close">✕</button></header>
        {children}
      </div>
    </div>
  );
}

export const Err = ({ msg }: { msg?: string }) => (msg ? <p className="error" role="alert">{msg}</p> : null);

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="stat"><div className="muted small">{label}</div><div className="v">{value}</div>{sub && <div className="small muted">{sub}</div>}</div>;
}

/** Horizontal bar rows: label, bar sized to the largest value, figure. */
export function Bars({ rows }: { rows: { label: string; value: number; text: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.label}>
          <span className="bl">{r.label}</span>
          <span className="track"><span style={{ width: `${Math.max(1, (r.value / max) * 100)}%` }} /></span>
          <span className="bv">{r.text}</span>
        </div>
      ))}
    </div>
  );
}
