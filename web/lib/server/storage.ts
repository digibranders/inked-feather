/* Where uploaded files are kept: Neon's online storage when its keys are set, otherwise a private folder on this computer.
   Nothing online is open to the public. Every file is handed over by this server, or through a link it has signed. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from './errors.ts';
import { signedUrl, storageRegion, type StorageKeys } from './s3.ts';

const KEY = /^[0-9a-f-]{36}\.(jpg|png|webp|epub|pdf|docx|part)$/;
const BUCKET = 'inked-feather-files';
const REQUEST_SECONDS = 60;
export const UPLOAD_LINK_SECONDS = 600;

interface Online { endpoint: string; keys: StorageKeys }
function online(): Online | null {
  const { AWS_ENDPOINT_URL_S3: endpoint, AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret, AWS_REGION: region } = process.env;
  return endpoint && id && secret ? { endpoint, keys: { id, secret, region: storageRegion(endpoint, region) } } : null;
}
export const storesOnline = (): boolean => online() !== null;

function checked(key: string): string {
  if (!KEY.test(key)) throw new Error('That is not a storage key');
  return key;
}
function place(key: string): string {
  if (process.env.VERCEL) throw new ApiError('no_storage', 'File storage is not set up on this server yet.', 503);
  return join(/* turbopackIgnore: true */ process.env.FILES_FOLDER ?? join(process.cwd(), '.files'), checked(key));
}

const addressIn = ({ endpoint }: Online, path: string): URL => new URL(`${endpoint.replace(/\/$/, '')}/${BUCKET}${path}`);
/* Answers with whatever the storage said when it is one of the expected results, and throws for anything else. */
async function ask(at: Online, method: string, path: string, { body, headers, fine = [] }: { body?: Uint8Array; headers?: Record<string, string>; fine?: number[] } = {}): Promise<Response> {
  const response = await fetch(signedUrl({ method, url: addressIn(at, path), seconds: REQUEST_SECONDS, keys: at.keys }), {
    method, cache: 'no-store', signal: AbortSignal.timeout(REQUEST_SECONDS * 1000), ...(headers ? { headers } : {}), ...(body ? { body: new Uint8Array(body) } : {}),
  });
  if (response.ok || fine.includes(response.status)) return response;
  throw new Error(`File storage answered ${response.status} to ${method}: ${(await response.text()).slice(0, 300)}`);
}

export async function storeFile(key: string, bytes: Uint8Array): Promise<void> {
  const at = online();
  if (at) {
    await ask(at, 'PUT', `/${checked(key)}`, { body: bytes });
    return;
  }
  const path = place(key);
  await mkdir(/* turbopackIgnore: true */ join(path, '..'), { recursive: true });
  await writeFile(/* turbopackIgnore: true */ path, bytes, { flag: 'wx' });
}

export async function openFile(key: string): Promise<Buffer> {
  const at = online();
  return at ? Buffer.from(await (await ask(at, 'GET', `/${checked(key)}`)).arrayBuffer()) : readFile(/* turbopackIgnore: true */ place(key));
}

export async function deleteFile(key: string): Promise<void> {
  const at = online();
  if (at) await ask(at, 'DELETE', `/${checked(key)}`, { fine: [404] });
  else await rm(/* turbopackIgnore: true */ place(key), { force: true });
}

/* Lets a browser send one file of this exact size straight to the online storage. */
export function uploadLink(key: string, size: number): string {
  const at = online();
  if (!at) throw new Error('There is no online storage to send a file to');
  return signedUrl({ method: 'PUT', url: addressIn(at, `/${checked(key)}`), seconds: UPLOAD_LINK_SECONDS, keys: at.keys, size });
}

/* Every link is signed for one file, so browsers on any address may use one. */
const CORS = Buffer.from('<CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedHeader>*</AllowedHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>');

/* Makes the private bucket if it is missing, lets browsers send files to it, and proves it by sending a small one the way a
   browser does. Returns false when there is no online storage. */
export async function prepareStorage(): Promise<boolean> {
  const at = online();
  if (!at) return false;
  await ask(at, 'PUT', '', { fine: [409] });
  await ask(at, 'PUT', '?cors', { body: CORS, headers: { 'Content-Type': 'application/xml', 'Content-MD5': createHash('md5').update(CORS).digest('base64') } });
  const key = `${crypto.randomUUID()}.part`;
  const sample = Buffer.from('Inked Feather storage check');
  const link = uploadLink(key, sample.length);
  const allowed = await fetch(link, { method: 'OPTIONS', headers: { 'Origin': 'https://example.com', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' }, signal: AbortSignal.timeout(REQUEST_SECONDS * 1000) });
  if (!allowed.ok || !allowed.headers.get('access-control-allow-origin')) throw new Error(`File storage does not let browsers send files (${allowed.status})`);
  const sent = await fetch(link, { method: 'PUT', body: new Uint8Array(sample), signal: AbortSignal.timeout(REQUEST_SECONDS * 1000) });
  if (!sent.ok) throw new Error(`File storage refused a signed link: ${sent.status} ${(await sent.text()).slice(0, 300)}`);
  try {
    if (!(await openFile(key)).equals(sample)) throw new Error('File storage gave back a different file');
  } finally {
    await deleteFile(key);
  }
  return true;
}
