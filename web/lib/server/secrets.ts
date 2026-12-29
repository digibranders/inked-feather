import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

function secret(): string {
  const value = process.env.AUTH_SECRET ?? '';
  if (value.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  return value;
}

export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
/* Six digits are easy to guess from a plain hash, so codes are hashed with the server's secret. */
export const hashPrivate = (...parts: string[]): string => createHmac('sha256', secret()).update(JSON.stringify(parts)).digest('hex');

export function sameHash(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/* For secrets that must be read back, such as an authenticator key. Without the server's own secret they are unreadable. */
const lockKey = (): Buffer => Buffer.from(hkdfSync('sha256', secret(), '', 'inked-feather stored secrets', 32));

/* The shop's own push key, a number below the curve's limit. Made from the server's secret, so there is nothing more to set up. */
export const pushSecret = (): Buffer => Buffer.from(hkdfSync('sha256', secret(), '', 'inked-feather push key', 32));

export function lock(bytes: Uint8Array): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', lockKey(), iv);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function unlock(locked: string): Buffer {
  const all = Buffer.from(locked, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', lockKey(), all.subarray(0, 12));
  decipher.setAuthTag(all.subarray(12, 28));
  return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]);
}
