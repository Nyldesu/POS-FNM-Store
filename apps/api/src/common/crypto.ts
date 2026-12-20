import * as bcrypt from 'bcryptjs';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';

export const hashSecret = (s: string) => bcrypt.hash(s, 10);
export const checkSecret = (s: string, hash: string | null | undefined) => (hash ? bcrypt.compare(s, hash) : Promise.resolve(false));
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomKey = (bytes = 24) => randomBytes(bytes).toString('base64url');
export const randomDigits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');

/** HMAC for short codes (OTP). Keyed with the server secret so a leaked table can't be brute-forced offline. */
export const hmac = (s: string) => createHmac('sha256', process.env.JWT_SECRET ?? 'dev').update(s).digest('hex');
export const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Encryption key for secrets the server must be able to show again (till device keys). */
const secretBoxKey = () => createHash('sha256').update(`${process.env.JWT_SECRET ?? 'dev'}:device-keys`).digest();

/** AES-256-GCM. Output: base64url(iv).base64url(tag).base64url(ciphertext) */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretBoxKey(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

/** Returns null if the value can't be decrypted (for example, the server secret changed). */
export function decryptSecret(box: string): string | null {
  try {
    const [iv, tag, data] = box.split('.').map((p) => Buffer.from(p, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', secretBoxKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
