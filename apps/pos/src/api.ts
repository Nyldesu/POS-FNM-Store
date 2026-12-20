// Talks to the API. The device key identifies this till; the token identifies the cashier.

export interface Approval { staffCode: string; pin: string }
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data?: unknown) {
    super(message);
  }
}

const BASE = import.meta.env.VITE_API_URL ?? '/api';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export const device = {
  get key() { return store.get('pos.deviceKey'); },
  set key(v: string | null) { store.set('pos.deviceKey', v); },
};

let token: string | null = null;
export const setToken = (t: string | null) => { token = t; };

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(device.key ? { 'x-device-key': device.key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server. Check the connection.');
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? res.statusText, data);
  return data as T;
}
