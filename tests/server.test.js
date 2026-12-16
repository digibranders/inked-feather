const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { viewFrom } = require('../server/collect.js');
const { createAuth } = require('../server/auth.js');
const { createApi } = require('../server/api.js');

const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const BOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const body = (extra = {}) => ({ visitor: 'abc12345', visit: 'vis12345', path: '/books', source: 'google.com', touch: true, timezone: 'Asia/Kolkata', ...extra });
const headers = (extra = {}) => ({ 'user-agent': DESKTOP, ...extra });
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

test('a sent view is described from the request and keeps no address', () => {
  assert.deepEqual(viewFrom(body({ touch: false }), headers({ 'user-agent': PHONE, 'x-forwarded-for': '203.0.113.9' })), {
    visitor: 'abc12345', visit: 'vis12345', path: '/books', source: 'google.com', country: 'India', device: 'Mobile', browser: 'Other',
  });
});

test('a country named by the hosting provider wins over the time zone', () => {
  assert.equal(viewFrom(body(), headers({ 'x-vercel-ip-country': 'US' })).country, 'United States');
  assert.equal(viewFrom(body(), headers({ 'cf-ipcountry': 'XX' })).country, 'India');
});

test('order numbers and queries are removed again on the server', () => {
  assert.equal(viewFrom(body({ path: '/order/10481?email=a@b.c' }), headers()).path, '/order/[id]');
});

test('crawlers and malformed views are refused', () => {
  assert.equal(viewFrom(body(), headers({ 'user-agent': BOT })), null);
  assert.equal(viewFrom(body(), {}), null);
  [null, 'text', body({ visitor: 'x' }), body({ visit: '<script>' }), body({ path: 'books' }), body({ source: 'not a host' })]
    .forEach((bad) => assert.equal(viewFrom(bad, headers()), null, JSON.stringify(bad)));
});

test('a session token works until it expires and cannot be altered', () => {
  let time = 1000;
  const auth = createAuth({ password: 'correct-horse', secret: 's'.repeat(32), now: () => time });
  assert.equal(auth.signIn('wrong', 'ip'), null);
  const token = auth.signIn('correct-horse', 'ip');
  assert.equal(auth.check(token), true);
  assert.equal(auth.check(`9${token}`), false);
  assert.equal(auth.check(undefined), false);
  time += auth.lifetime + 1;
  assert.equal(auth.check(token), false);
});

test('repeated wrong passwords are locked out for a while', () => {
  let time = 0;
  const auth = createAuth({ password: 'correct-horse', secret: 's'.repeat(32), now: () => time });
  for (let i = 0; i < 5; i += 1) auth.signIn('no', 'a');
  assert.equal(auth.locked('a'), true);
  assert.equal(auth.signIn('correct-horse', 'a'), null);
  assert.ok(auth.signIn('correct-horse', 'b'));
  time += 16 * 60 * 1000;
  assert.ok(auth.signIn('correct-horse', 'a'));
});

async function serve(t, store) {
  const auth = createAuth({ password: 'correct-horse', secret: 's'.repeat(32) });
  const api = createApi({ store, auth, log: () => {} });
  const server = http.createServer((req, res) => api(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, data, extra = {}) => fetch(base + path, { method: 'POST', headers: { 'user-agent': DESKTOP, ...extra }, body: typeof data === 'string' ? data : JSON.stringify(data) });
  return { base, post };
}
const memoryStore = () => {
  const rows = [];
  return {
    rows,
    add: async (view) => { rows.push({ at: new Date().toISOString(), ...view }); },
    between: async (from, until) => rows.filter((r) => new Date(r.at) >= from && new Date(r.at) < until),
    online: async () => new Set(rows.map((r) => r.visitor)).size,
  };
};

test('a view can be sent by anyone but the report needs a sign-in', async (t) => {
  const store = memoryStore();
  const { base, post } = await serve(t, store);
  assert.equal((await post('/api/collect', body())).status, 204);
  assert.equal(store.rows.length, 1);
  assert.equal((await fetch(`${base}/api/report?from=2026-01-01&to=2026-01-02`)).status, 401);
  assert.equal((await post('/api/session', { password: 'nope' })).status, 401);
  const signedIn = await post('/api/session', { password: 'correct-horse' });
  assert.equal(signedIn.status, 204);
  const cookie = signedIn.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Strict/);

  const day = new Date();
  const today = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const response = await fetch(`${base}/api/report?from=${today}&to=${today}`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.summary.views, 1);
  assert.equal(report.summary.group, 'hour');
  assert.equal(report.online, 1);
  assert.equal((await fetch(`${base}/api/report?from=junk&to=junk`, { headers: { cookie: cookie.split(';')[0] } })).status, 400);
});

test('bad, oversized and foreign requests are turned away', async (t) => {
  const store = memoryStore();
  const { base, post } = await serve(t, store);
  assert.equal((await post('/api/collect', '{nonsense')).status, 400);
  assert.equal((await post('/api/collect', 'x'.repeat(5000))).status, 413);
  assert.equal((await post('/api/collect', body(), { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post('/api/collect', body(), { 'user-agent': BOT })).status, 204);
  assert.equal((await fetch(`${base}/api/collect`)).status, 405);
  assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
  assert.equal(store.rows.length, 0);
});

test('a database that is down is reported without details', async (t) => {
  const down = async () => { throw new Error('password authentication failed for user x'); };
  const { post } = await serve(t, { add: down, between: down, online: down });
  const response = await post('/api/collect', body());
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /authentication/);
});

test('signing out clears the cookie, and one address cannot flood the collector', async (t) => {
  const store = memoryStore();
  const { base, post } = await serve(t, store);
  const out = await fetch(`${base}/api/session`, { method: 'DELETE' });
  assert.equal(out.status, 204);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  for (let i = 0; i < 120; i += 1) assert.equal((await post('/api/collect', body())).status, 204);
  assert.equal((await post('/api/collect', body())).status, 429);
});
