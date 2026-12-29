'use strict';
/* The shop's client for the real server, checked against the mock it replaces. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const mock = require('../site/js/api.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'web', 'engine', 'api.remote.js'), 'utf8');
function client(answer, data = { bookById: () => null, reviewData: () => ({ reviews: [] }) }) {
  const calls = [];
  const window = {
    IFData: data, AbortSignal, URLSearchParams, FormData,
    fetch: async (url, init) => { calls.push({ url, ...init }); return answer(url, init); },
  };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(source, window);
  return { api: window.IFApi, calls };
}
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('it has every function the screens use from the mock', () => {
  const { api } = client(() => reply(200, {}));
  /* Only the demo's own controls are missing. */
  const demo = new Set(['DEMO_OTP', 'setLatency', 'setClock', 'reset', 'forgetSession', 'dev', 'orders.advance', 'returns.advance']);
  for (const [name, value] of Object.entries(mock)) {
    if (demo.has(name)) continue;
    assert.equal(typeof api[name], typeof value, name);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const inner of Object.keys(value)) if (!demo.has(`${name}.${inner}`)) assert.equal(typeof api[name][inner], typeof value[inner], `${name}.${inner}`);
    }
  }
  for (const name of ['RETURN_REASONS', 'CANCEL_REASONS']) assert.deepEqual(Object.keys(api[name]), Object.keys(mock[name]), name);
  assert.deepEqual([...api.contact.topics], [...mock.contact.topics]);
  assert.deepEqual([...api.feedback.topics], [...mock.feedback.topics]);
});

test('a refusal from the server becomes an error the screens understand', async () => {
  const { api } = client(() => reply(429, { error: { code: 'too_soon', message: 'Wait.', retryIn: 12, fields: { phone: 'x' } } }));
  await assert.rejects(api.auth.sendOtp('1'), (e) => e.code === 'too_soon' && e.message === 'Wait.' && e.retryIn === 12 && e.fields.phone === 'x' && e.status === 429);
});

test('no internet and a broken answer both read as plain sentences', async () => {
  await assert.rejects(client(() => { throw new TypeError('failed'); }).api.auth.me(), (e) => e.code === 'offline' && /internet/.test(e.message));
  await assert.rejects(client(() => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('no'); } })).api.auth.me(), (e) => e.code === 'unavailable');
});

test('what is typed goes into the address safely', async () => {
  const { api, calls } = client(() => reply(200, {}));
  await api.orders.get('IF-1&x=2');
  assert.equal(calls[0].url, '/api/orders?id=IF-1%26x%3D2');
  assert.equal(calls[0].method, 'GET');
});

test('an e-book download asks for a link first, and the browser names the file from the server', async () => {
  const { api, calls } = client((url) => reply(200, url === '/api/library' ? { url: '/api/library/file?book=attar&key=k' } : []));
  assert.deepEqual({ ...(await api.library.download('attar')) }, { url: '/api/library/file?book=attar&key=k' });
  assert.deepEqual([calls[0].method, calls[0].url, calls[0].body], ['POST', '/api/library', '{"bookId":"attar"}']);
});

test('customers’ own reviews replace the sample ones', async () => {
  const D = require('../site/js/data.js');
  const book = D.bookById('salt-road');
  const answers = { ratings: [0, 0, 0, 1, 1], reviews: [{ rating: 5, title: 'Good', text: 'Very good.', reviewer: 'Asha R.', verified: true }] };
  const shown = await client(() => reply(200, answers), D).api.reviews.list(book.id);
  assert.deepEqual([shown.average, shown.ratingCount, shown.reviewCount, shown.isDemo], [4.5, 2, 1, false]);
  const none = await client(() => reply(200, { ratings: [0, 0, 0, 0, 0], reviews: [] }), D).api.reviews.list(book.id);
  assert.equal(none.isDemo, true, 'a made-up book with no real review keeps its labelled samples');
});

test('a search is sent without waiting, and a failure is not shown', async () => {
  const { api, calls } = client(() => reply(500, { error: { code: 'server', message: 'x' } }));
  await api.searches.record('tagore', 2);
  assert.equal(calls[0].body, '{"term":"tagore","found":2}');
});

test('asking to be told, and joining the newsletter, reach the server', async () => {
  const { api, calls } = client(() => reply(200, {}));
  await api.stockAlerts.ask({ bookId: 'attar', format: 'paperback', email: 'a@b.co' });
  await api.newsletter.join('a@b.co');
  assert.deepEqual(calls.map((c) => c.url), ['/api/shop/stock-alerts', '/api/shop/newsletter']);
});

test('a manuscript is sent as a form with its file, and the browser sets the type itself', async () => {
  const { api, calls } = client(() => reply(200, { id: 'M-101' }));
  const form = new FormData();
  assert.equal((await api.manuscripts.send(form)).id, 'M-101');
  assert.deepEqual([calls[0].method, calls[0].url, calls[0].body === form, calls[0].headers], ['POST', '/api/shop/manuscripts', true, undefined]);
});
