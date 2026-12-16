const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../site/js/analytics.js');

const memory = (seed = {}) => {
  const data = { ...seed };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } };
};
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const visit = (at, extra = {}) => ({ path: '#/', referrer: '', host: 'inked.test', ua: DESKTOP, width: 1440, timezone: 'Asia/Kolkata', at: new Date(at), ...extra });

test('a page view records what kind of visitor it was', () => {
  const store = memory();
  T.track(store, visit('2026-12-10T10:00:00', { path: '#/book/the-salt-road', ua: PHONE, width: 390, referrer: 'https://www.google.com/search?q=x' }));
  const [view] = T.load(store).views;
  assert.equal(view.path, '/book/the-salt-road');
  assert.equal(view.device, 'Mobile');
  assert.equal(view.browser, 'Safari');
  assert.equal('os' in view, false);
  assert.equal(view.country, 'India');
  assert.equal(view.source, 'google.com');
});

test('order numbers and query strings never reach the record', () => {
  assert.equal(T.cleanPath('#/order/10481'), '/order/[id]');
  assert.equal(T.cleanPath('#/books?format=ebook'), '/books');
  assert.equal(T.cleanPath(''), '/');
});

test('the same browser stays one visitor, and a long gap starts a new visit', () => {
  const store = memory();
  T.track(store, visit('2026-12-10T10:00:00'));
  T.track(store, visit('2026-12-10T10:05:00', { path: '#/books' }));
  T.track(store, visit('2026-12-10T12:00:00'));
  const { views } = T.load(store);
  assert.equal(new Set(views.map((v) => v.visitor)).size, 1);
  assert.equal(new Set(views.map((v) => v.visit)).size, 2);
});

test('reloading the same page straight away is one view, and damaged storage starts afresh', () => {
  const store = memory({ 'if-analytics': '{nonsense' });
  T.track(store, visit('2026-12-10T10:00:00'));
  T.track(store, visit('2026-12-10T10:00:01'));
  assert.equal(T.load(store).views.length, 1);
});

test('the summary counts visitors, views, bounces and the change on the period before', () => {
  const at = (day) => new Date(`2026-12-${day}T09:00:00`).toISOString();
  const row = (day, visitor, visitId, path, country = 'India') => ({ at: at(day), visitor, visit: visitId, path, country, device: 'Mobile', browser: 'Chrome', source: 'Direct' });
  const views = [
    row('02', 'z', 'z1', '/'),
    row('09', 'a', 'a1', '/'), row('09', 'a', 'a1', '/books'),
    row('10', 'b', 'b1', '/', 'United States'),
    row('10', 'a', 'a2', '/books'),
  ];
  const s = T.summarise(views, { now: new Date('2026-12-10T18:00:00'), days: 7 });
  assert.equal(s.visitors, 2);
  assert.equal(s.views, 4);
  assert.equal(s.bounceRate, 67);
  assert.equal(s.change.visitors, 100);
  assert.equal(s.series.length, 7);
  assert.deepEqual(s.series.at(-1), { date: s.series.at(-1).date, visitors: 2, views: 2, bounceRate: 100 });
  assert.equal(s.series.at(-2).bounceRate, 0);
  assert.deepEqual(s.pages.map((p) => [p.name, p.visitors, p.views]), [['/', 2, 2], ['/books', 1, 2]]);
  assert.deepEqual(s.countries.map((c) => [c.name, c.visitors]), [['India', 1], ['United States', 1]]);
  assert.equal('systems' in s, false);
});

test('with no earlier traffic there is no change to report', () => {
  const s = T.summarise([], { now: new Date('2026-12-10'), days: 30 });
  assert.equal(s.visitors, 0);
  assert.equal(s.bounceRate, 0);
  assert.equal(s.change.visitors, null);
});

test('sample traffic is the same every time and covers several countries', () => {
  const now = new Date('2026-12-10T18:00:00');
  const books = ['the-salt-road', 'tiffin'];
  assert.deepEqual(T.sample(now, books), T.sample(now, books));
  const s = T.summarise(T.sample(now, books), { now, days: 30 });
  assert.ok(s.visitors > 100);
  assert.ok(s.countries.length > 3);
  assert.ok(T.sample(now, books).every((v) => new Date(v.at) <= now));
});

test('people online are those seen in the last five minutes', () => {
  const now = new Date('2026-12-10T18:00:00');
  const seen = (visitor, minutesAgo) => ({ visitor, at: new Date(now - minutesAgo * 60000).toISOString() });
  assert.equal(T.online([seen('a', 1), seen('a', 2), seen('b', 4), seen('c', 9)], now), 2);
});

test('a referrer is matched to its brand, including its redirect and country addresses', () => {
  const found = ['google.com', 'google.co.in', 'l.instagram.com', 'm.facebook.com', 't.co', 'x.com', 'wa.me', 'linkedin.com'].map(T.brandOf);
  assert.deepEqual(found, ['google', 'google', 'instagram', 'facebook', 'x', 'x', 'whatsapp', 'linkedin']);
  assert.equal(T.brandOf('notgoogle.com'), null);
  assert.equal(T.brandOf('example.org'), null);
});

const key = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
const span = (r) => [key(r.from), key(r.to)];

test('each preset covers the right days', () => {
  const now = new Date('2026-12-16T15:00:00'); // a Wednesday
  assert.deepEqual(span(T.rangeFor('today', now)), ['2026-12-16', '2026-12-16']);
  assert.deepEqual(span(T.rangeFor('yesterday', now)), ['2026-12-15', '2026-12-15']);
  assert.deepEqual(span(T.rangeFor('7', now)), ['2026-12-10', '2026-12-16']);
  assert.deepEqual(span(T.rangeFor('week', now)), ['2026-12-14', '2026-12-16']);
  assert.deepEqual(span(T.rangeFor('month', now)), ['2026-12-1', '2026-12-16']);
});

test('chosen dates are put in order and never run past today', () => {
  const now = new Date('2026-12-16T15:00:00');
  assert.deepEqual(span(T.rangeFor('custom', now, { from: '2026-12-09', to: '2026-12-02' })), ['2026-12-2', '2026-12-9']);
  assert.deepEqual(span(T.rangeFor('custom', now, { from: '2026-12-10', to: '2027-01-05' })), ['2026-12-10', '2026-12-16']);
  assert.deepEqual(span(T.rangeFor('custom', now, { from: '2026-12-04', to: '' })), ['2026-12-4', '2026-12-4']);
  assert.equal(T.rangeFor('custom', now, { from: '', to: '' }), null);
  assert.equal(T.rangeFor('custom', now, { from: '2026-02-30', to: '2026-03-01' }), null);
});

const rowAt = (at, visitor) => ({ at: new Date(at).toISOString(), visitor, visit: `${visitor}-${at}`, path: '/', country: 'India', device: 'Mobile', browser: 'Chrome', source: 'Direct' });

test('one day is broken into hours, stopping at the present one', () => {
  const now = new Date('2026-12-16T15:30:00');
  const s = T.summarise([rowAt('2026-12-16T09:10:00', 'a'), rowAt('2026-12-15T09:10:00', 'b')], { now, ...T.rangeFor('today', now) });
  assert.equal(s.group, 'hour');
  assert.equal(s.series.length, 16);
  assert.equal(s.series[9].visitors, 1);
  assert.equal(s.visitors, 1);
  assert.equal(s.change.visitors, 0);
});

test('a longer period can be grouped by week or month', () => {
  const now = new Date('2026-12-16T15:00:00');
  const views = [rowAt('2026-11-20T10:00:00', 'a'), rowAt('2026-12-08T10:00:00', 'b'), rowAt('2026-12-09T10:00:00', 'b'), rowAt('2026-12-15T10:00:00', 'c')];
  const from = new Date('2026-11-18T00:00:00');
  const weekly = T.summarise(views, { now, from, to: now, group: 'week' });
  assert.deepEqual(weekly.series.map((p) => [key(p.date), p.views]), [['2026-11-18', 1], ['2026-11-23', 0], ['2026-11-30', 0], ['2026-12-7', 2], ['2026-12-14', 1]]);
  assert.equal(weekly.series[3].visitors, 1);
  /* Months are only offered once the period is longer than one. */
  assert.equal(T.summarise(views, { now, from, to: now, group: 'month' }).group, 'day');
  const monthly = T.summarise(views, { now, from: new Date('2026-11-05T00:00:00'), to: now, group: 'month' });
  assert.deepEqual(monthly.series.map((p) => [key(p.date), p.views]), [['2026-11-5', 1], ['2026-12-1', 3]]);
});

test('tracking hands back what to send to the server, and nothing for a reload', () => {
  const store = memory();
  const sent = T.track(store, visit('2026-12-10T10:00:00', { path: '#/books', referrer: 'https://l.instagram.com/x', width: 390 }));
  assert.deepEqual(Object.keys(sent).sort(), ['path', 'source', 'timezone', 'touch', 'visit', 'visitor']);
  assert.equal(sent.source, 'l.instagram.com');
  assert.equal(T.track(store, visit('2026-12-10T10:00:01', { path: '#/books' })), null);
});

test('the device comes from what the browser says it is, not how wide the window is', () => {
  const device = (extra) => { const store = memory(); T.track(store, visit('2026-12-10T10:00:00', extra)); return T.load(store).views[0].device; };
  const android = (kind) => `Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 ${kind}Safari/537.36`;
  assert.equal(device({ width: 600 }), 'Desktop');
  assert.equal(device({ ua: PHONE, width: 850 }), 'Mobile');
  assert.equal(device({ ua: android('Mobile ') }), 'Mobile');
  assert.equal(device({ ua: android('') }), 'Tablet');
  assert.equal(device({ ua: DESKTOP, touch: true }), 'Tablet'); // an iPad calls itself a Mac
});

test('a tagged link names its source even when the app sends no referrer', () => {
  const source = (extra) => { const store = memory(); return T.track(store, visit('2026-12-10T10:00:00', extra)).source; };
  assert.equal(source({ search: '?utm_source=whatsapp' }), 'wa.me');
  assert.equal(source({ path: '#/book/tiffin?utm_source=Instagram' }), 'instagram.com');
  assert.equal(source({ search: '?utm_source=unheard-of', referrer: 'https://www.google.com/' }), 'google.com');
});
