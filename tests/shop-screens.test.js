'use strict';
/* The shop's screens, drawn without a browser: what a customer reads for a given order, price or book. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'site', 'js', file), 'utf8');

/* A page with only the parts these files touch while loading. */
function shop({ remote = false } = {}) {
  const kept = new Map();
  const window = {
    location: { hash: '' }, addEventListener: () => {}, matchMedia: () => ({ matches: false }),
    localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) },
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({}) },
    setTimeout, clearTimeout, console, Intl, Date, URL,
  };
  window.window = window;
  window.IFReader = { has: () => false, FREE_PAGES: 5 };
  window.IFSamples = {};
  vm.createContext(window);
  ['data.js', 'covers.js', 'ui.js', 'views.js'].forEach((file) => vm.runInContext(read(file), window, { filename: file }));
  if (remote) window.IFApi = { remote: true };
  return { window, V: window.IFViews, U: window.IFUI, D: window.IFData, state: window.IFUI.state };
}

const HOME = { line1: '12 Lake Road', line2: '', landmark: 'Near the park', city: 'Mumbai', state: 'Maharashtra', pincode: '400001' };
const order = (over = {}) => ({
  id: 'IF-10500', status: 'shipped', createdAt: '2026-12-20T05:00:00.000Z',
  lines: [{ bookId: 'salt-road', title: 'The Salt Road', format: 'paperback', qty: 2, unit: 299, total: 598, warehouseId: 'bom' }],
  subtotal: 598, shipping: 0, discount: 59, total: 539, coupon: 'FIRSTPAGE10',
  contact: { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210' }, address: HOME,
  payment: { method: 'COD', status: 'cash_on_delivery' },
  events: [{ status: 'confirmed', at: '2026-12-20T05:00:00.000Z' }, { status: 'packed', at: '2026-12-21T06:30:00.000Z' }, { status: 'shipped', at: '2026-12-22T07:00:00.000Z' }],
  promisedBy: '2026-12-24', holdUntil: null,
  shipments: [{ courier: 'Delhivery', tracking: 'DL123', url: 'https://track.example.com/DL123', warehouseId: 'bom', shippedAt: '2026-12-22T07:00:00.000Z', deliveredAt: null }],
  cancellation: null, refund: null, can: { cancel: false, pay: false }, ...over,
});
const show = (s, o) => { s.state.orderView = o; return s.V.track(o.id).html; };

test('an order page shows the courier, the tracking link, the promised day, the address and the price', () => {
  const html = show(shop({ remote: true }), order());
  for (const text of ['Delhivery', 'DL123', 'https://track.example.com/DL123', '24 Dec', 'Near the park', 'Maharashtra', '₹539', 'FIRSTPAGE10', 'Need help']) assert.ok(html.includes(text), text);
});

test('a tracking link that is not a web address is never made into a link', () => {
  const html = show(shop({ remote: true }), order({ shipments: [{ ...order().shipments[0], url: 'javascript:alert(1)' }] }));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('DL123'));
});

test('what a customer typed is always shown as text', () => {
  const html = show(shop({ remote: true }), order({ address: { ...HOME, line1: '<img src=x onerror=alert(1)>' }, contact: { ...order().contact, name: '<b>x</b>' } }));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>x</b>'));
});

test('the real shop has no demo controls, and the design files keep theirs', () => {
  assert.ok(!/demo/i.test(show(shop({ remote: true }), order())));
  assert.ok(/order-advance/.test(show(shop(), order())));
  assert.ok(!/demo/i.test(shop({ remote: true }).V.signInHtml({ step: 'code', mode: 'email', email: 'a@b.in' })));
});

test('an order still opens when one of its books has left the shop', () => {
  const s = shop({ remote: true });
  const gone = order({ status: 'delivered', lines: [{ ...order().lines[0], bookId: 'not-here', title: 'A Lost Book' }] });
  assert.ok(show(s, gone).includes('A Lost Book'));
  s.state.session.email = 'asha@example.com';
  s.state.myOrders = [gone];
  assert.ok(s.V.orders().html.includes('A Lost Book'));
  assert.ok(s.V.trackSheet(gone.id).includes('A Lost Book'));
  s.state.orderView = { ...gone, status: 'confirmed', can: { cancel: true, pay: false } };
  assert.ok(s.V.cancelPage({ other: 'Other' }).html.includes('A Lost Book'));
});

test('an unpaid order can be paid, and says until when it is held', () => {
  const html = show(shop({ remote: true }), order({ status: 'pending_payment', events: [{ status: 'pending_payment', at: '2026-12-20T05:00:00.000Z' }], shipments: [], payment: { method: 'UPI', status: 'failed' }, holdUntil: '2026-12-20T05:30:00.000Z', can: { cancel: true, pay: true } }));
  assert.ok(html.includes('data-action="order-pay"'));
  assert.ok(html.includes('data-action="order-cancel"'));
  assert.ok(/11:00/.test(html));
});

test('the price the server gave wins over the sum made in the browser', () => {
  const s = shop({ remote: true });
  s.state.cart = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  s.state.coupon = 'SECRET50';
  assert.equal(s.V.amounts().off, 0);
  s.state.quote = { key: s.V.quoteKey(), subtotal: 299, discount: 50, shipping: 49, total: 298, coupon: { code: 'SECRET50', status: 'applied', message: '' }, lines: [] };
  assert.deepEqual({ ...s.V.amounts() }, { sub: 299, off: 50, ship: 49, total: 298, code: 'SECRET50' });
  s.state.cart[0].qty = 2;
  assert.equal(s.V.amounts().off, 0, 'an answer for an older cart is not used');
});

test('a book page shows the printed price only when it is higher', () => {
  const s = shop({ remote: true });
  const b = s.D.bookById('salt-road');
  assert.ok(!s.V.book(b.id, 'paperback').html.includes('MRP'));
  b.mrps = { paperback: b.prices.paperback + 100 };
  assert.match(s.V.book(b.id, 'paperback').html, /MRP[\s\S]*Save ₹100/);
  b.mrps = { paperback: b.prices.paperback };
  assert.ok(!s.V.book(b.id, 'paperback').html.includes('MRP'));
});

test('finding an order gives the same answer whatever was typed', () => {
  const s = shop({ remote: true });
  assert.ok(s.V.findOrder().html.includes('data-form="find-order"'));
  s.state.findSent = true;
  assert.ok(/If /.test(s.V.findOrder().html));
});

test('only the ways to pay that work are offered', () => {
  const s = shop({ remote: true });
  s.state.cart = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  s.state.gateway = null;
  assert.ok(!s.V.checkout().html.includes('value="UPI"'));
  assert.ok(s.V.checkout().html.includes('value="COD"'));
  s.state.gateway = 'test';
  assert.ok(s.V.checkout().html.includes('value="UPI"'));
});

test('sign-in offers the mobile number only when texts can be sent', () => {
  const s = shop({ remote: true });
  s.state.sms = false;
  assert.ok(!s.V.signInHtml({ mode: 'email' }).includes('data-signin-field="phone"'));
  assert.ok(s.V.signInHtml({ mode: 'email' }).includes('data-signin-field="email"'));
  s.state.sms = true;
  assert.ok(s.V.signInHtml({ mode: 'phone' }).includes('data-signin-field="phone"'));
});

test('a parcel that came back is explained, with the refund on its way', () => {
  const html = show(shop({ remote: true }), order({ status: 'rto', events: [...order().events, { status: 'rto', at: '2026-12-27T07:00:00.000Z' }], payment: { method: 'UPI', status: 'paid' }, refund: { amount: 539, status: 'due' } }));
  assert.ok(html.includes('Came back to us'));
  assert.ok(html.includes('₹539 will go back to your original payment method'));
  assert.ok(html.includes('data-action="order-again"'));
  assert.ok(!html.includes('undefined'));
});

test('an order from another account does not ask a signed-in customer to sign in', () => {
  const screen = shop({ remote: true });
  screen.state.orderView = null;
  screen.state.session = { phone: '', email: 'asha@example.com' };
  const { html } = screen.V.track('IF-1');
  assert.ok(html.includes('You are signed in as asha@example.com'));
  assert.ok(!html.includes('data-action="open-signin"'));
});

test('the invoice link is there once the invoice has been made, and not before', () => {
  const link = '/api/orders/invoice?order=IF-10500';
  assert.ok(show(shop({ remote: true }), order({ invoice: true })).includes(link));
  assert.ok(!show(shop({ remote: true }), order({ invoice: false })).includes(link));
  assert.ok(!show(shop(), order()).includes(link));
});

test('writers can send a manuscript from the publishing page when the server can keep it', () => {
  const s = shop({ remote: true });
  assert.ok(!s.V.info('publishing').html.includes('data-form="manuscript"'));
  s.window.IFApi.manuscripts = { send: () => {}, genres: ['Fiction', 'Poetry'] };
  const { html } = s.V.info('publishing');
  assert.ok(html.includes('data-form="manuscript"') && html.includes('type="file"') && html.includes('Poetry'));
  assert.ok(!s.V.info('about').html.includes('data-form="manuscript"'));
});

test('the cart page has the same cart a phone opens from the bag icon', () => {
  const s = shop({ remote: true });
  s.state.cart = [{ bookId: 'attar', format: 'paperback', qty: 1 }];
  const { html } = s.V.cartPage();
  assert.ok(html.includes(`<div class="bag-phone is-full">${s.V.cartLines()}</div>`));
  assert.ok(html.includes('class="pg-bar"'));
  assert.ok(html.includes('class="bag-summary"'), 'wide screens keep their two columns');
});

test('checkout starts with the number or email typed at sign-in, and the account comes first', () => {
  const s = shop({ remote: true });
  s.state.cart = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  const box = (name) => new RegExp(`<input id="f-${name}"[^>]*>`).exec(s.V.checkout().html)[0];
  assert.ok(!box('phone').includes('value='));
  s.state.typedContact = { phone: '9811122336', email: 'asha@example.com' };
  assert.ok(box('phone').includes('value="9811122336"'));
  assert.ok(box('email').includes('value="asha@example.com"'));
  s.state.session = { phone: '9123456780', email: '' };
  s.state.profile = { name: 'Asha', email: '', phone: '9123456780', addresses: [] };
  assert.ok(box('phone').includes('value="9123456780"'));
  assert.ok(box('email').includes('value="asha@example.com"'));
});

test('the state menu and the select behind it show the same saved state', () => {
  const s = shop({ remote: true });
  s.state.cart = [{ bookId: 'salt-road', format: 'paperback', qty: 1 }];
  assert.match(s.V.checkout().html, /id="f-state"[^>]*><span>Choose your state</);
  s.state.session = { phone: '9123456780', email: '' };
  s.state.profile = { name: 'Asha', email: '', phone: '9123456780', addresses: [{ ...HOME, id: 'a1', isDefault: true }] };
  const { html } = s.V.checkout();
  assert.match(html, /<option selected>Maharashtra</);
  assert.match(html, /id="f-state"[^>]*><span>Maharashtra</);
  assert.match(html, /data-value="Maharashtra" aria-selected="true"/);
});

test('the courier logo stands in for its name, and an unknown courier shows its name', () => {
  const { COURIERS } = require('../site/admin/model.js');
  const by = (courier) => show(shop({ remote: true }), order({ shipments: [{ ...order().shipments[0], courier }] }));
  for (const courier of COURIERS) {
    const logo = by(courier).match(/<strong class="tk-courier"><img src="([^"]+)" alt="([^"]+)" title="[^"]+"><\/strong>/);
    assert.ok(logo, courier);
    assert.equal(logo[2], courier);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'site', logo[1])), logo[1]);
  }
  assert.match(by('Local <van>'), /<strong class="tk-courier"><span>Local &lt;van&gt;<\/span>/);
});

test('a guest order offers to save the details with the number filled in, and only when that makes sense', () => {
  const s = shop({ remote: true });
  s.state.sms = true;
  const byPhone = show(s, order());
  assert.match(byPhone, /data-form="signin-phone" data-mode="phone" data-then="save-details"/);
  assert.match(byPhone, /name="phone"[^>]*value="9876543210"/);
  s.state.sms = false;
  assert.match(show(s, order()), /name="email"[^>]*value="asha@example\.com"/);
  assert.doesNotMatch(show(s, order({ status: 'cancelled' })), /save-details/);
  assert.doesNotMatch(show(s, order({ status: 'pending_payment', can: { cancel: true, pay: true } })), /save-details/);
  s.state.session.phone = '9876543210';
  assert.doesNotMatch(show(s, order()), /save-details/);
  assert.doesNotMatch(show(shop(), order()), /save-details/);
});

test('a book sold on another website shows a link there, and no way to add it to the cart here', () => {
  const s = shop();
  const book = s.D.bookById('salt-road');
  const before = s.V.book(book.id);
  assert.match(before.html, /class="btn btn-solid btn-block buy-main" data-action="(add|stock-alert)"/);
  book.sales = { print: { url: 'https://www.amazon.in/dp/1?a=1&b="x"', label: '' }, ebook: { url: 'https://www.flipkart.com/p/1', label: '' } };
  const page = s.V.book(book.id);
  assert.match(page.html, /<a class="btn btn-solid btn-block buy-main shop-(amazon|flipkart)" href="https:\/\/www\.(amazon|flipkart)[^"]*" target="_blank" rel="noopener noreferrer"><svg[\s\S]*?<\/svg>Buy on (Amazon|Flipkart)/);
  assert.doesNotMatch(page.html, /buy-main" data-action/);
  assert.match(page.buyBar, /Buy on (Amazon|Flipkart)/);
  assert.doesNotMatch(page.buyBar, /data-action="(add|buy-now)"/);
  assert.match(s.V.formatNote(book, 'ebook'), /Sold on Flipkart/);
});

test('an Amazon or Flipkart link wears that shop’s colours and logo, and any other shop wears ours', () => {
  const s = shop();
  const book = s.D.bookById('salt-road');
  const button = (url) => { book.sales = { print: { url, label: '' } }; return s.V.book(book.id).html.match(/<a class="[^"]*buy-main[^"]*"[\s\S]*?<\/a>/)[0]; };
  assert.match(button('https://www.amazon.in/dp/1'), /class="btn btn-solid btn-block buy-main shop-amazon"[\s\S]*<svg/);
  assert.match(button('https://www.flipkart.com/p/1'), /shop-flipkart"[\s\S]*<svg/);
  const ours = button('https://books.example.org/p');
  assert.doesNotMatch(ours, /shop-|<svg/);
  assert.match(ours, /class="btn btn-solid btn-block buy-main"/);
});

test('a customer who has used the first-order offer is not offered it again', () => {
  const s = shop();
  s.state.session.phone = '9876543210';
  s.state.myOrders = [];
  const page = () => s.V.account().html;
  assert.match(page(), /your first order/);
  s.state.offerUsed = true;
  assert.doesNotMatch(page(), /your first order|take-offer/);
  assert.match(page(), /Free delivery over/);
});

test('a long book list comes a page at a time, and starts over when the filters change', () => {
  const s = shop();
  const cards = () => (s.V.resultsHtml().match(/<article class="card/g) || []).length;
  assert.ok(s.D.BOOKS.length > 24, 'the catalogue is long enough to page');
  assert.equal(cards(), 24);
  assert.ok(s.V.resultsHtml().includes('data-action="more-books"'));
  s.state.booksShown += 24;
  assert.equal(cards(), Math.min(48, s.D.BOOKS.length));
  s.state.filters.sort = 'low';
  assert.equal(cards(), 24);
  s.state.booksShown = 1000;
  assert.equal(cards(), s.D.BOOKS.length);
  assert.ok(!s.V.resultsHtml().includes('data-action="more-books"'));
});

test('the delivery box shows the pincode field, then the date with a way to change it', () => {
  const s = shop({ remote: true });
  const book = s.D.bookById('attar');
  const box = () => s.V.deliverBox(book, 'paperback');
  assert.match(box(), /name="pincode"/);
  assert.doesNotMatch(box(), /7-day returns/);
  s.state.pincode = '400050';
  const key = s.V.deliverKey('attar', 'paperback');
  s.state.deliver = { key, serviceable: true, city: 'Mumbai', arrivesBy: '2027-01-01' };
  assert.doesNotMatch(box(), /name="pincode"/);
  assert.match(box(), /Mumbai 400050/);
  assert.match(box(), /data-action="deliver-change"/);
  s.state.deliverEdit = key;
  assert.match(box(), /name="pincode"[^>]*value="400050"/);
  s.state.deliverEdit = '';
  s.state.deliver = { key, error: 'We could not find that pincode.' };
  assert.match(box(), /name="pincode"/, 'a wrong pincode can be typed again');
  assert.match(box(), /role="alert"[^>]*>.*We could not find that pincode/);
});

test('spines on the hero shelf carry the cover artwork, the whole title and a sensible thickness', () => {
  const s = shop();
  const book = (over) => ({ ...s.D.bookById('attar'), ...over });
  const wide = (html) => Number(html.match(/--w:(\d+)px/)[1]);
  const thin = s.V.shelfBook(book({ pages: 90 }), 3);
  assert.match(thin, /class="spine is-(wrap|panel|paper)"/);
  assert.match(thin, /<img class="spine-pic" src="assets\/covers\/attar\.webp/);
  assert.ok(wide(s.V.shelfBook(book({ pages: 1685 }), 3)) <= 2.5 * wide(thin), 'a very long book is thick, not a box');
  assert.match(s.V.shelfBook(book({ title: 'Alice’s Adventures in Wonderland' }), 3), /is-long[^>]*>[\s\S]*Alice&#39;s Adventures in Wonderland<\/span>/);
  assert.match(s.V.shelfBook(s.D.bookById('last-breaths'), 1), /has-art/);
});

/* ---- Updates ---- */
const backRequest = (over = {}) => ({ id: 'RT-1', orderId: 'IF-10500', title: 'The Salt Road', status: 'rejected', rejectedReason: 'The book was <written> in', events: [{ status: 'requested', at: '2026-12-27T05:00:00.000Z' }, { status: 'rejected', at: '2026-12-28T05:00:00.000Z' }], ...over });

test('updates tell the customer what happened to their orders, newest first', () => {
  const s = shop({ remote: true });
  const cancelled = order({ id: 'IF-10501', status: 'cancelled', cancellation: { reason: 'shop', reasonLabel: 'Cancelled by Inked Feather', note: '' }, events: [{ status: 'paid', at: '2026-12-23T05:00:00.000Z' }, { status: 'cancelled', at: '2026-12-24T05:00:00.000Z' }, { status: 'refund:done', at: '2026-12-25T05:00:00.000Z' }] });
  const list = s.V.updatesFrom([order(), cancelled], [backRequest()]);
  assert.deepEqual([...list].map((u) => `${u.orderId} ${u.title}`), [
    'IF-10500 Return not accepted', 'IF-10501 Refund sent', 'IF-10501 Order cancelled', 'IF-10501 Payment received', 'IF-10500 On the way', 'IF-10500 Packed', 'IF-10500 Order confirmed']);
});

test('only news the customer did not cause is counted as new', () => {
  const s = shop({ remote: true });
  const own = order({ status: 'cancelled', cancellation: { reason: 'mistake', reasonLabel: 'Ordered by mistake', note: '' }, events: [{ status: 'confirmed', at: '2026-12-28T05:00:00.000Z' }, { status: 'cancelled', at: '2026-12-28T06:00:00.000Z' }] });
  s.state.updates = s.V.updatesFrom([own], []);
  s.state.updatesSeen = '2026-12-27T00:00:00.000Z';
  assert.equal(s.V.newUpdates().length, 0);
  s.state.updates = s.V.updatesFrom([order()], [backRequest()]);
  assert.equal(s.V.newUpdates().length, 1);
  s.state.updatesSeen = '2026-12-28T05:00:00.000Z';
  assert.equal(s.V.newUpdates().length, 0);
});

test('the updates page links to each order, escapes what staff wrote, and asks strangers to sign in', () => {
  const s = shop({ remote: true });
  assert.match(s.V.updates().html, /data-action="open-signin" data-then="updates"/);
  s.state.session.email = 'asha@example.com';
  assert.match(s.V.updates().html, /No updates yet/);
  s.state.updates = s.V.updatesFrom([order()], [backRequest()]);
  s.state.updatesSeen = '2026-12-27T12:00:00.000Z';
  const { html } = s.V.updates();
  assert.match(html, /href="#\/order\/IF-10500"/);
  assert.match(html, /&lt;written&gt;/);
  assert.equal(html.match(/class="is-new"/g).length, 1);
  assert.match(s.V.accountMenu(), /#\/updates/);
});

/* ---- messages on the phone ---- */
test('an order on its way offers messages, unless they are on, impossible here, or the order is over', () => {
  const s = shop({ remote: true });
  const mine = order({ can: { cancel: false, pay: false, notify: true } });
  assert.ok(!show(s, mine).includes('push-row'), 'nothing is offered until the browser has been asked');
  s.state.push = 'off';
  assert.match(show(s, mine), /data-action="push-on"/);
  assert.ok(!show(s, order()).includes('push-row'), 'someone who only has the link cannot be told');
  assert.ok(!show(s, order({ ...mine, status: 'delivered' })).includes('push-row'));
  for (const push of ['on', 'none', 'blocked']) { s.state.push = push; assert.ok(!show(s, mine).includes('push-row'), push); }
  s.state.push = 'iphone';
  assert.match(show(s, mine), /Add to Home Screen/);
});

test('the updates page says whether messages are on, and can turn them off', () => {
  const s = shop({ remote: true });
  s.state.push = 'on';
  assert.ok(!s.V.updates().html.includes('push-row'), 'signed out');
  s.state.session.email = 'asha@example.com';
  assert.match(s.V.updates().html, /data-action="push-off"/);
  s.state.push = 'off';
  assert.match(s.V.updates().html, /data-action="push-on"/);
  s.state.push = 'blocked';
  assert.match(s.V.updates().html, /blocked/);
  assert.ok(!/data-action="push-/.test(s.V.updates().html));
});
