'use strict';
/* The money and publishing screens on the real server, drawn without a browser. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'site', 'admin', 'live-business.js'), 'utf8');
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const statement = { rows: [{ bookId: 'attar', title: 'Attar', format: 'paperback', copies: 4, value: 1796, rate: 7.5, royalty: 135 }], earned: 135, recouped: 0, unearned: 0, paid: 0, gross: 135, tds: 14, tdsRate: 10, payable: 121, waiting: null };
const RATES = { startsOn: '2026-12-01', hardcover: 10, paperback: 7.5, ebook: 25 };

function admin(over = {}, permissions = null) {
  const sent = [];
  const drawn = {};
  const store = { royalties: [], printRuns: [], trade: [], submissions: [], orders: [], business: {}, ...over };
  const author = { id: 'farah', name: 'Farah Q', from: 'Delhi' };
  const attar = { id: 'attar', title: 'Attar', prices: { paperback: 449 }, author: 'Farah Q' };
  const app = {
    A: { TAX: {} }, D: { AUTHORS: [author], BOOKS: [attar], WAREHOUSES: [{ id: 'bom', city: 'Mumbai' }], FORMATS: { hardcover: { label: 'Hardcover' }, paperback: { label: 'Paperback' }, ebook: { label: 'E-book' } }, TODAY: new Date(), authorById: (id) => (id === 'farah' ? author : null), bookById: (id) => (id === 'attar' ? attar : null), booksBy: () => [attar] },
    P: { send: async (...args) => { sent.push(args); return { sheets: '<article>sheet</article>' }; } }, store, me: () => ({ role: 'author', authorId: 'farah' }),
    ui: {}, esc, money: (v) => `₹${v}`, day: () => '28 Dec', time: () => '10:00', icon: () => '', head: (t, s, x = '') => `${t}|${s}|${x}`, tabs: () => '', select: () => '', thumb: () => '', textField: (label, name, value) => `<input name="${name}" value="${esc(value)}">`,
    showDrawer: (title, body, foot = '') => { drawn.drawer = `${title}${body}${foot}`; }, showDoc: (title, sheets) => { drawn.doc = `${title}${sheets}`; }, allowed: (p) => !permissions || permissions.includes(p), toast: () => {}, render: () => {},
    PAGE_VIEWS: {}, LISTS: {}, drawers: {}, forms: {}, actions: {}, ACTION_PERMS: {}, FORM_PERMS: {}, DRAWER_PERMS: {},
  };
  const window = { document: { getElementById: () => null }, URLSearchParams, Date, Intl, console };
  window.window = window;
  vm.createContext(window);
  vm.runInContext(source, window);
  window.IFLiveBusiness(app);
  return { app, sent, drawn };
}
const form = (fields, dataset = {}) => ({ dataset, elements: Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value }])) });

test('royalties show the server’s figures, and an author without a contract says so', () => {
  const account = { authorId: 'farah', rates: RATES, advance: 0, payouts: [], statement };
  const { app, drawn } = admin({ royalties: [account] });
  assert.ok(app.PAGE_VIEWS.royalties().includes('₹121'));
  app.drawers.royalty('farah');
  assert.ok(drawn.drawer.includes('data-form="payout"') && drawn.drawer.includes('value="2026-12-01"'));
  const without = admin({ royalties: [{ ...account, rates: null, statement: { ...statement, rows: [], earned: 0, payable: 0, waiting: { copies: 2, since: '2026-11-03' } } }] });
  assert.ok(without.app.PAGE_VIEWS.royalties().includes('No contract yet'));
  without.app.drawers.royalty('farah');
  assert.ok(!without.drawn.drawer.includes('data-form="payout"') && without.drawn.drawer.includes('value="2026-11-03"'));
});

test('an author’s page shows only what the server gave them, and no way to record a payment', () => {
  const { app } = admin({ royalties: [{ authorId: 'farah', rates: RATES, advance: 0, payouts: [], statement }] }, ['own']);
  const html = app.PAGE_VIEWS.mine();
  assert.ok(html.includes('₹121') && !html.includes('data-form'));
  assert.ok(admin({}, ['own']).app.PAGE_VIEWS.mine().includes('Your books'));
});

test('what a writer or a bookshop typed is always shown as text', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const { app, drawn } = admin({
    submissions: [{ id: 'M-101', name: bad, email: 'a@b.co', title: bad, genre: 'Fiction', words: 100, synopsis: bad, status: 'new', note: '', at: new Date().toISOString(), size: 2048, kind: 'PDF' }],
    trade: [{ id: 'T-201', shop: bad, email: bad, address: bad, city: bad, state: 'Goa', pincode: '403001', gstin: '', discount: 35, status: 'enquiry', total: 100, placed: new Date().toISOString(), reference: '', invoice: '', lines: [{ bookId: 'attar', title: bad, format: 'paperback', qty: 10, unit: 449 }] }],
  });
  const pages = [app.PAGE_VIEWS.submissions(), app.PAGE_VIEWS.trade()];
  app.drawers.script('M-101'); pages.push(drawn.drawer);
  app.drawers.trade('T-201'); pages.push(drawn.drawer);
  pages.forEach((html) => assert.ok(!html.includes('<img src=x')));
});

test('only someone who records payments can mark a trade order paid', () => {
  const sent = { id: 'T-201', shop: 'Champaca', email: 'a@b.co', address: 'x', city: 'y', state: 'Goa', pincode: '403001', gstin: '', discount: 35, status: 'dispatched', total: 100, placed: new Date().toISOString(), reference: '', invoice: 'IF/26-27/00001', lines: [] };
  const packing = admin({ trade: [sent] }, ['trade']);
  packing.app.drawers.trade('T-201');
  assert.ok(!packing.drawn.drawer.includes('data-form="trade-paid"') && packing.drawn.drawer.includes('doc-invoice'));
  const accounts = admin({ trade: [sent] }, ['trade', 'payments.record']);
  accounts.app.drawers.trade('T-201');
  assert.ok(accounts.drawn.drawer.includes('data-form="trade-paid"'));
});

test('forms send plain numbers and leave out empty lines', async () => {
  const { app, sent } = admin();
  await app.forms.trade(form({ shop: 'Champaca', email: 'a@b.co', address: '7 Edward Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560052', gstin: '', discount: '35', book0: 'attar', format0: 'paperback', qty0: '1,000', book1: '', format1: 'paperback', qty1: '', book2: '', format2: 'paperback', qty2: '' }));
  assert.equal(JSON.stringify(sent[0]), JSON.stringify(['POST', 'trade-orders', { body: { shop: 'Champaca', email: 'a@b.co', address: '7 Edward Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560052', gstin: '', discount: 35, lines: [{ bookId: 'attar', format: 'paperback', qty: 1000 }] } }]));
  await app.forms.contract(form({ hardcover: '10', paperback: '7.5', ebook: '25', advance: '', startsOn: '2026-12-01' }, { id: 'farah' }));
  assert.equal(JSON.stringify(sent[1][2].body), JSON.stringify({ hardcover: 10, paperback: 7.5, ebook: 25, advance: 0, startsOn: '2026-12-01' }));
});

test('an invoice is the one the server kept', async () => {
  const { app, sent, drawn } = admin();
  await app.actions['doc-invoice']({ dataset: { id: 'IF-10500' } });
  assert.deepEqual([sent[0][0], sent[0][1]], ['GET', 'papers/IF-10500?kind=invoice']);
  await app.actions['doc-credit']({ dataset: { id: 'IF-10500' } });
  assert.equal(sent[1][1], 'papers/IF-10500?kind=credit');
  assert.ok(drawn.doc.includes('<article>sheet</article>'));
});
