import { NotFoundException } from '@nestjs/common';

/** Store's UTC offset, used for "today" and daily reports. Philippines = +08:00. */
export const STORE_UTC_OFFSET = process.env.STORE_UTC_OFFSET ?? '+08:00';

/** YYYY-MM-DD of `d` in the store's time zone. */
export function storeDate(d = new Date()): string {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(STORE_UTC_OFFSET)!;
  const mins = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  return new Date(d.getTime() + mins * 60_000).toISOString().slice(0, 10);
}

/** Start and end (exclusive) of a store-local day, as Date objects. */
export function dayRange(date: string): [Date, Date] {
  const start = new Date(`${date}T00:00:00${STORE_UTC_OFFSET}`);
  return [start, new Date(start.getTime() + 86_400_000)];
}

/**
 * Normalises a phone to E.164. Philippine mobiles can be typed as 0917 123 4567,
 * 917 123 4567, 63 917 123 4567 or +63 917 123 4567. Other countries need a leading +.
 */
export function normalisePhone(raw: string): string {
  const s = raw.replace(/[\s().-]/g, '');
  if (/^09\d{9}$/.test(s)) return `+63${s.slice(1)}`;
  if (/^9\d{9}$/.test(s)) return `+63${s}`;
  if (/^639\d{9}$/.test(s)) return `+${s}`;
  if (/^\+\d{8,15}$/.test(s)) return s;
  throw new Error('Enter a valid mobile number, e.g. 0917 123 4567');
}

/** Shows only the last 4 digits, for cashiers. */
export const maskPhone = (p: string | null) => (p ? `•••• ${p.slice(-4)}` : null);

export function found<T>(row: T | undefined, what = 'Record'): T {
  if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found` });
  return row;
}
