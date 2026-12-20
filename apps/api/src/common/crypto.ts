import * as bcrypt from 'bcryptjs';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

export const hashSecret = (s: string) => bcrypt.hash(s, 10);
export const checkSecret = (s: string, hash: string | null | undefined) => (hash ? bcrypt.compare(s, hash) : Promise.resolve(false));
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomKey = (bytes = 24) => randomBytes(bytes).toString('base64url');
export const randomDigits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');

/** HMAC for short codes (OTP). Keyed with the server secret so a leaked table can't be brute-forced offline. */
export const hmac = (s: string) => createHmac('sha256', process.env.JWT_SECRET ?? 'dev').update(s).digest('hex');
export const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
