/* Links to online file storage that speaks Amazon's S3 language, as Neon's does. A link is signed here with the secret key
   (AWS Signature Version 4), so whoever holds it can do that one thing to that one file until it runs out. */
import { createHash, createHmac } from 'node:crypto';

export interface StorageKeys { id: string; secret: string; region: string }
interface Wanted { method: string; url: URL; seconds: number; keys: StorageKeys; now?: Date; size?: number | undefined }

const hmac = (key: string | Buffer, text: string): Buffer => createHmac('sha256', key).update(text).digest();
const encoded = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/* Give a size, and the link only takes a file of exactly that many bytes. */
export function signedUrl({ method, url, seconds, keys, now = new Date(), size }: Wanted): string {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const scope = [time.slice(0, 8), keys.region, 's3', 'aws4_request'];
  const headers = [...(size === undefined ? [] : [`content-length:${size}`]), `host:${url.host}`];
  const names = headers.map((h) => h.slice(0, h.indexOf(':'))).join(';');
  const query = [
    ...url.searchParams, ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'], ['X-Amz-Credential', [keys.id, ...scope].join('/')],
    ['X-Amz-Date', time], ['X-Amz-Expires', String(seconds)], ['X-Amz-SignedHeaders', names],
  ].map(([name = '', value = '']) => `${encoded(name)}=${encoded(value)}`).sort().join('&');
  const request = [method, url.pathname, query, ...headers, '', names, 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', time, scope.join('/'), createHash('sha256').update(request).digest('hex')].join('\n');
  const signature = hmac(scope.reduce<string | Buffer>((key, part) => hmac(key, part), `AWS4${keys.secret}`), toSign).toString('hex');
  return `${url.origin}${url.pathname}?${query}&X-Amz-Signature=${signature}`;
}

/* Vercel runs on Amazon too and may set AWS_REGION to where the server is, so the storage's own address is believed first. */
export const storageRegion = (endpoint: string, fallback: string | undefined): string => /\.([a-z]{2}(?:-[a-z]+)+-\d)\.aws\.neon\.tech$/.exec(new URL(endpoint).hostname)?.[1] ?? fallback ?? 'us-east-1';
