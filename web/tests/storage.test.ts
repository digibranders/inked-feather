import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { startStorage } from './fake-storage.ts';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { files, submissions } from '../db/schema.ts';
import { keepUpload } from '../lib/server/files.ts';
import { signedUrl, storageRegion } from '../lib/server/s3.ts';
import { deleteFile, openFile, prepareStorage, storeFile } from '../lib/server/storage.ts';
import { receiveManuscript, startManuscript } from '../lib/server/submissions.ts';
import { finishUpload, startUpload } from '../lib/server/uploads.ts';

const PDF = Buffer.from('%PDF-1.4\nbody\nstartxref\n9\n%%EOF\n');
const SCRIPT = { name: 'Sunita Rao', email: 'sunita@example.com', title: 'The Weighbridge', genre: 'Fiction', words: '78000', synopsis: 'A clerk notices the same truck crossing twice a night for a year.' };
let storage: Awaited<ReturnType<typeof startStorage>>;
before(async () => {
  storage = await startStorage();
  Object.assign(process.env, storage.env);
  await prepareStorage();
});
beforeEach(freshDatabase);
after(async () => {
  for (const name of Object.keys(storage.env)) delete process.env[name];
  await storage.stop();
  await closeDatabase();
});
const put = (url: string, body: Buffer) => fetch(url, { method: 'PUT', body: new Uint8Array(body) });

test('a link is signed the way Amazon documents it', () => {
  const link = new URL(signedUrl({ method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), seconds: 86400, now: new Date('2013-05-24T00:00:00Z'), keys: { id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' } }));
  assert.equal(link.searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
});

test('the region comes from the storage address, because the server has a region of its own', () => {
  assert.equal(storageRegion('https://br-a-b-1.storage.c-2.ap-southeast-1.aws.neon.tech', 'us-east-1'), 'ap-southeast-1');
  assert.equal(storageRegion('http://127.0.0.1:9000', 'us-east-2'), 'us-east-2');
});

test('files are kept, opened and deleted online, and setting up again changes nothing', async () => {
  const key = `${crypto.randomUUID()}.pdf`;
  await storeFile(key, PDF);
  await prepareStorage();
  assert.deepEqual(storage.files(), [key]);
  assert.ok((await openFile(key)).equals(PDF));
  await deleteFile(key);
  await deleteFile(key);
  await assert.rejects(openFile(key));
  await assert.rejects(async () => storeFile('../secret', PDF));
});

test('a big e-book goes straight to storage and is checked before it counts', async () => {
  const link = await startUpload('ebook', PDF.length);
  assert.ok(link);
  assert.equal((await put(link.url, Buffer.concat([PDF, PDF]))).status, 403, 'a file of another size is refused');
  await assert.rejects(finishUpload('ebook', { id: link.id, name: 'a.pdf' }), { code: 'no_file' });
  assert.equal((await put(link.url, PDF)).status, 200);
  await assert.rejects(finishUpload('cover', { id: link.id, name: 'a.pdf' }), { code: 'no_file' });
  const kept = await finishUpload('ebook', { id: link.id, name: 'a.pdf' });
  assert.deepEqual([kept.name, kept.mime, kept.size], ['a.pdf', 'application/pdf', PDF.length]);
  const rows = await database().select().from(files);
  assert.deepEqual(rows.map((f) => [f.kind, f.private]), [['ebook', true]]);
  assert.deepEqual(storage.files(), [rows[0]?.storageKey], 'the copy it arrived as is gone');
  await deleteFile(rows[0]?.storageKey ?? '');
});

test('a big file of the wrong kind or size is refused and not kept', async () => {
  await assert.rejects(startUpload('ebook', 51 * 1024 * 1024), { code: 'too_large' });
  await assert.rejects(startUpload('ebook', 0), { code: 'bad_request' });
  const link = await startUpload('ebook', 20);
  assert.ok(link);
  await put(link.url, Buffer.alloc(20));
  await assert.rejects(finishUpload('ebook', { id: link.id, name: 'x.pdf' }), { code: 'wrong_type' });
  assert.deepEqual(storage.files(), []);
  assert.equal((await database().select().from(files)).length, 0);
});

test('an upload nobody finished is cleared after a day', async () => {
  const link = await startUpload('ebook', PDF.length);
  assert.ok(link);
  await put(link.url, PDF);
  await database().update(files).set({ createdAt: sql`now() - interval '25 hours'` }).where(eq(files.id, link.id));
  const { id } = await keepUpload('ebook', 'b.pdf', PDF);
  assert.deepEqual((await database().select().from(files)).map((f) => f.id), [id]);
  assert.equal(storage.files().length, 1);
  await deleteFile(storage.files()[0] ?? '');
});

test('a big manuscript goes straight to storage, and a mistake in the form does not lose it', async () => {
  await assert.rejects(startManuscript({ email: 'no', size: PDF.length }, 'here'), (error: { fields?: object }) => 'email' in (error.fields ?? {}));
  const link = await startManuscript({ email: SCRIPT.email, size: PDF.length }, 'here');
  assert.ok(link);
  await put(link.url, PDF);
  await assert.rejects(receiveManuscript({ ...SCRIPT, title: '', upload: link.id }, Buffer.alloc(0), 'here'), { status: 422 });
  await receiveManuscript({ ...SCRIPT, upload: link.id }, Buffer.alloc(0), 'here');
  const [kept] = await database().select().from(submissions);
  assert.deepEqual(storage.files(), [kept?.fileKey]);
  assert.equal(kept?.fileBytes, PDF.length);
  await assert.rejects(startManuscript({ email: SCRIPT.email, size: PDF.length }, 'here'), { code: 'too_soon' });
});

test('without online storage the browser is told to send the file here instead', async () => {
  const address = process.env.AWS_ENDPOINT_URL_S3;
  delete process.env.AWS_ENDPOINT_URL_S3;
  try { assert.equal(await startUpload('ebook', PDF.length), null); } finally { process.env.AWS_ENDPOINT_URL_S3 = address; }
});
