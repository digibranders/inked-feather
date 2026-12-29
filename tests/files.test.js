const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createFiles, sniff } = require('../server/files.js');
const { createAuth } = require('../server/auth.js');
const { createApi } = require('../server/api.js');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const epub = (mime = 'application/epub+zip') => {
  const name = Buffer.from('mimetype');
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(name.length, 26);
  return Buffer.concat([head, name, Buffer.from(mime), Buffer.alloc(30)]);
};

test('a file is recognised by what it contains, not by its name', () => {
  assert.equal(sniff('cover', JPEG), 'jpg');
  assert.equal(sniff('cover', PNG), 'png');
  assert.equal(sniff('backdrop', WEBP), 'webp');
  assert.equal(sniff('ebook', epub()), 'epub');
  assert.equal(sniff('ebook', PDF), 'pdf');
  assert.equal(sniff('cover', PDF), null);
  assert.equal(sniff('ebook', JPEG), null);
  assert.equal(sniff('ebook', epub('application/zip')), null);
  assert.equal(sniff('cover', Buffer.from('<svg onload=alert(1)>')), null);
});

test('files are kept per kind and book, replaced by a new upload, and refused when the id is not plain', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'if-files-'));
  const files = createFiles({ dir });
  files.save('cover', 'tiffin', JPEG);
  assert.equal(files.find('cover', 'tiffin').ext, 'jpg');
  files.save('cover', 'tiffin', PNG);
  assert.equal(files.find('cover', 'tiffin').ext, 'png');
  assert.equal(fs.readdirSync(path.join(dir, 'cover')).length, 1);
  assert.equal(files.find('ebook', 'tiffin'), null);
  files.remove('cover', 'tiffin');
  assert.equal(files.find('cover', 'tiffin'), null);
  for (const bad of ['../x', 'a/b', '', 'A B', 'x'.repeat(81)]) assert.throws(() => files.save('cover', bad, JPEG), /id/i);
  assert.throws(() => files.save('cover', 'ok', PDF), /type/i);
  fs.rmSync(dir, { recursive: true });
});

async function serve(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'if-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auth = createAuth({ password: 'correct-horse', secret: 's'.repeat(32) });
  const api = createApi({ store: { add: async () => {}, between: async () => [], online: async () => 0 }, auth, files: createFiles({ dir }), log: () => {} });
  const server = http.createServer((req, res) => api(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const signed = await fetch(`${base}/api/session`, { method: 'POST', body: JSON.stringify({ password: 'correct-horse' }) });
  const cookie = signed.headers.get('set-cookie').split(';')[0];
  return { base, cookie, put: (route, body, headers = {}) => fetch(base + route, { method: 'PUT', body, headers }) };
}

test('only a signed-in publisher can upload, and what is uploaded can be read back', async (t) => {
  const { base, cookie, put } = await serve(t);
  assert.equal((await put('/api/files/cover/tiffin', JPEG)).status, 401);
  const saved = await put('/api/files/cover/tiffin', JPEG, { cookie });
  assert.equal(saved.status, 200);
  const info = await saved.json();
  assert.match(info.url, /^\/api\/files\/cover\/tiffin\?v=\d+$/);
  const shown = await fetch(base + info.url);
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get('content-type'), 'image/jpeg');
  assert.equal(shown.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), JPEG);
  assert.equal((await fetch(`${base}/api/files/cover/missing`)).status, 404);
});

test('an e-book downloads as an attachment, and removing it takes it away', async (t) => {
  const { base, cookie, put } = await serve(t);
  assert.equal((await put('/api/files/ebook/tiffin', epub(), { cookie })).status, 200);
  const got = await fetch(`${base}/api/files/ebook/tiffin`);
  assert.equal(got.headers.get('content-type'), 'application/epub+zip');
  assert.match(got.headers.get('content-disposition'), /^attachment/);
  assert.equal((await fetch(`${base}/api/files/ebook/tiffin`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${base}/api/files/ebook/tiffin`, { method: 'DELETE', headers: { cookie } })).status, 204);
  assert.equal((await fetch(`${base}/api/files/ebook/tiffin`)).status, 404);
});

test('the wrong kind of file, a bad id, a foreign page and an oversized body are all refused', async (t) => {
  const { base, cookie, put } = await serve(t);
  assert.equal((await put('/api/files/cover/tiffin', PDF, { cookie })).status, 415);
  assert.equal((await put('/api/files/ebook/tiffin', JPEG, { cookie })).status, 415);
  assert.equal((await put('/api/files/cover/Bad%20Id', JPEG, { cookie })).status, 404);
  assert.equal((await put('/api/files/cover/tiffin', JPEG, { cookie, origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await put('/api/files/cover/tiffin', Buffer.concat([JPEG, Buffer.alloc(8 * 1024 * 1024)]), { cookie })).status, 413);
});
