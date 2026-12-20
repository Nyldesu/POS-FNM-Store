'use client';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';
const KEY = 'admin.token';

export const session = {
  get token() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set token(v: string | null) { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* ignore */ } },
  get user(): { name: string; role: 'MANAGER' | 'ADMIN' } | null {
    try { return JSON.parse(localStorage.getItem(KEY + '.user') ?? 'null'); } catch { return null; }
  },
  set user(v) { try { v ? localStorage.setItem(KEY + '.user', JSON.stringify(v)) : localStorage.removeItem(KEY + '.user'); } catch { /* ignore */ } },
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function api<T = any>(method: string, path: string, body?: unknown, raw = false): Promise<T> {
  const t = session.token;
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw && res.ok) return (await res.text()) as T;
  const data = await res.json().catch(() => null);
  if (res.status === 401 && t) {
    session.token = null;
    location.href = '/login';
  }
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? res.statusText);
  return data;
}

export const money = (c: number | null | undefined) =>
  c === null || c === undefined ? '—' : (c < 0 ? '−' : '') + '₱' + (Math.abs(c) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const toCents = (s: string) => (/^\d+(\.\d{0,2})?$/.test(String(s).trim()) ? Math.round(parseFloat(s) * 100) : NaN);
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const d = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');
/** Today in the Philippines (UTC+8) as YYYY-MM-DD. */
export const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
export const METHOD: Record<string, string> = {
  CASH: 'Cash', CARD: 'Card', GCASH: 'GCash', MAYA: 'Maya', QRPH: 'QR Ph', OTHER: 'Other', PAYNOW: 'PayNow', NETS_QR: 'NETS QR',
};
