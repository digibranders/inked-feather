/* Codes from an authenticator app (RFC 6238: SHA-1, 30 seconds, 6 digits, which every app supports). */
import { createHmac } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function base32(bytes: Uint8Array): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((five) => ALPHABET[parseInt(five.padEnd(5, '0'), 2)]).join('');
}

export function totp(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const currentStep = (now = Date.now()): number => Math.floor(now / 1000 / STEP_SECONDS);

/* The step a code belongs to, or null. One step either side is allowed for clocks that are a little off. */
export const matchingStep = (secret: Uint8Array, code: string, now = Date.now()): number | null =>
  [0, -1, 1].map((d) => currentStep(now) + d).find((step) => totp(secret, step) === code) ?? null;

export const setupLink = (email: string, secret: Uint8Array): string =>
  `otpauth://totp/${encodeURIComponent(`Inked Feather:${email}`)}?secret=${base32(secret)}&issuer=${encodeURIComponent('Inked Feather')}`;
