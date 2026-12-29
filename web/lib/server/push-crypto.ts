/* Web push, by its open standards, so no outside account or library is needed: RFC 8291 locks each message so that only the
   customer's own browser can read it, and RFC 8292 signs it so that only this shop can send it. */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type ECDH, type KeyObject } from 'node:crypto';
import { SITE_URL } from '../indexing.ts';
import { pushSecret } from './secrets.ts';

export interface PushKeys { p256dh: string; auth: string }

const CURVE = 'prime256v1';
const RECORD_BYTES = 4096;
const TOKEN_HOURS = 12;
const derive = (secret: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number): Buffer => Buffer.from(hkdfSync('sha256', secret, salt, info, length));

/* The browser's key has to be a real point on the curve. Anything else fails here, before it is stored. */
export function isPushKey(p256dh: string): boolean {
  const point = Buffer.from(p256dh, 'base64url');
  if (point.length !== 65 || point[0] !== 4) return false;
  try {
    const probe = createECDH(CURVE);
    probe.generateKeys();
    probe.computeSecret(point);
    return true;
  } catch {
    return false;
  }
}

/* A fresh key and salt for every message. They are only handed in by the test that follows the standard's own example. */
export function encryptPush(text: string, keys: PushKeys, fixed?: { sender: ECDH; salt: Buffer }): Buffer {
  const sender = fixed?.sender ?? createECDH(CURVE);
  if (!fixed) sender.generateKeys();
  const salt = fixed?.salt ?? randomBytes(16);
  const [theirs, ours] = [Buffer.from(keys.p256dh, 'base64url'), sender.getPublicKey()];
  const secret = derive(sender.computeSecret(theirs), Buffer.from(keys.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derive(secret, salt, 'Content-Encoding: nonce\0', 12));
  /* The byte 2 marks the last, and here the only, record. */
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_BYTES);
  return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, sealed]);
}

function shopKey(): { publicKey: Buffer; privateKey: KeyObject } {
  const secret = pushSecret();
  const pair = createECDH(CURVE);
  pair.setPrivateKey(secret);
  const publicKey = pair.getPublicKey();
  const [x, y] = [publicKey.subarray(1, 33), publicKey.subarray(33)].map((part) => part.toString('base64url'));
  return { publicKey, privateKey: createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: secret.toString('base64url'), x, y }, format: 'jwk' }) };
}

/* Given to browsers when messages are turned on. They then accept messages from this shop only. */
export const pushPublicKey = (): string => shopKey().publicKey.toString('base64url');

export function vapidHeader(endpoint: string): string {
  const { publicKey, privateKey } = shopKey();
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const said = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + TOKEN_HOURS * 3600, sub: SITE_URL })}`;
  const signature = sign('sha256', Buffer.from(said), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${said}.${signature}, k=${publicKey.toString('base64url')}`;
}
