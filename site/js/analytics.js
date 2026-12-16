/* Counts page views on the store, sends each to the server, and sums them up.
   The server uses the same rules, so both sides are kept in this one file. This browser
   holds its anonymous ID and recent views, which is how a visit is told apart from a new one. */
(function (root) {
  'use strict';

  const KEY = 'if-analytics';
  const MAX_VIEWS = 50;
  const VISIT_GAP = 30 * 60 * 1000;
  const RELOAD_GAP = 5 * 1000;

  const ZONES = {
    'Asia/Kolkata': 'India', 'Asia/Calcutta': 'India', 'Asia/Dubai': 'United Arab Emirates', 'Asia/Singapore': 'Singapore',
    'Asia/Kathmandu': 'Nepal', 'Asia/Dhaka': 'Bangladesh', 'Asia/Colombo': 'Sri Lanka', 'Asia/Karachi': 'Pakistan',
    'Europe/London': 'United Kingdom', 'Europe/Berlin': 'Germany', 'Europe/Paris': 'France', 'Europe/Amsterdam': 'Netherlands',
    'America/New_York': 'United States', 'America/Chicago': 'United States', 'America/Denver': 'United States',
    'America/Los_Angeles': 'United States', 'America/Toronto': 'Canada', 'America/Vancouver': 'Canada',
    'Australia/Sydney': 'Australia', 'Australia/Melbourne': 'Australia',
  };

  const browserOf = (ua) => (/Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Other');
  /* Read from the browser's own description, since a window's width says little about the machine.
     An iPad describes itself as a Mac, and only its touch screen gives it away. */
  const deviceOf = (ua, touch) => (/iPhone|iPod|Android.*Mobile|Windows Phone/.test(ua) ? 'Mobile'
    : /iPad|Android/.test(ua) || (touch && /Macintosh/.test(ua)) ? 'Tablet' : 'Desktop');

  const countryOf = (timezone) => ZONES[timezone] || 'Unknown';

  function sourceOf(referrer, host) {
    try {
      const from = new URL(referrer).hostname.replace(/^www\./, '');
      return from && from !== String(host).split(':')[0].replace(/^www\./, '') ? from : 'Direct';
    } catch { return 'Direct'; }
  }

  const BRANDS = [
    ['google', /(^|\.)google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/],
    ['instagram', /(^|\.)instagram\.com$/], ['facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/],
    ['x', /(^|\.)(x\.com|twitter\.com|t\.co)$/], ['whatsapp', /(^|\.)(wa\.me|whatsapp\.com)$/],
    ['linkedin', /(^|\.)(linkedin\.com|lnkd\.in)$/],
  ];
  const brandOf = (host) => (BRANDS.find(([, address]) => address.test(host)) || [null])[0];

  /* Apps such as WhatsApp send no referrer, so a link shared there can say where it was shared:
     add ?utm_source=whatsapp. Only names in this list are believed. */
  const TAGS = {
    google: 'google.com', instagram: 'instagram.com', facebook: 'facebook.com', x: 'x.com', twitter: 'x.com',
    whatsapp: 'wa.me', linkedin: 'linkedin.com',
  };
  function taggedSource(...addresses) {
    const names = addresses.map((address) => new URLSearchParams(String(address || '').split('?')[1]).get('utm_source'));
    const name = String(names.find(Boolean) || '').toLowerCase();
    return Object.hasOwn(TAGS, name) ? TAGS[name] : null;
  }

  /* The address as it is safe to keep: no query, and no order numbers. */
  function cleanPath(hash) {
    const path = `/${String(hash || '').replace(/^#?\/*/, '').split('?')[0]}`.replace(/(.)\/+$/, '$1');
    return path.replace(/^\/order\/.+$/, '/order/[id]').slice(0, 80);
  }

  function load(storage) {
    try {
      const saved = JSON.parse(storage.getItem(KEY));
      if (saved && typeof saved.visitor === 'string' && Array.isArray(saved.views)) return saved;
    } catch { /* damaged or blocked storage starts afresh */ }
    return { visitor: '', views: [] };
  }

  const newId = () => Math.random().toString(36).slice(2, 10);

  function track(storage, { path, search, referrer, host, ua, touch = false, timezone, at = new Date() }) {
    const state = load(storage);
    state.visitor = state.visitor || newId();
    const clean = cleanPath(path);
    const last = state.views[state.views.length - 1];
    const gap = last ? at - new Date(last.at) : Infinity;
    if (last && last.path === clean && gap < RELOAD_GAP) return null;
    const carriesOn = last && gap < VISIT_GAP;
    const view = {
      at: at.toISOString(), path: clean, visitor: state.visitor, visit: carriesOn ? last.visit : newId(),
      source: carriesOn ? last.source : taggedSource(search, path) || sourceOf(referrer, host), country: countryOf(timezone),
      device: deviceOf(ua, touch), browser: browserOf(ua),
    };
    state.views.push(view);
    state.views = state.views.slice(-MAX_VIEWS);
    try { storage.setItem(KEY, JSON.stringify(state)); } catch { /* a full or blocked browser must not break the store */ }
    return { visitor: view.visitor, visit: view.visit, path: view.path, source: view.source, touch, timezone };
  }

  const startOfDay = (date, back = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - back);
  const unique = (views, field) => new Set(views.map((v) => v[field])).size;

  function ranked(views, field) {
    const groups = new Map();
    views.forEach((v) => {
      const group = groups.get(v[field]) || { name: v[field], people: new Set(), views: 0 };
      group.people.add(v.visitor);
      group.views += 1;
      groups.set(v[field], group);
    });
    return [...groups.values()].map((g) => ({ name: g.name, visitors: g.people.size, views: g.views }))
      .sort((a, b) => b.visitors - a.visitors || b.views - a.views || a.name.localeCompare(b.name));
  }

  function totals(views) {
    const visits = new Map();
    views.forEach((v) => visits.set(v.visit, (visits.get(v.visit) || 0) + 1));
    const single = [...visits.values()].filter((n) => n === 1).length;
    const visitors = unique(views, 'visitor');
    return {
      visitors, views: views.length,
      perVisitor: visitors ? Math.round((views.length / visitors) * 10) / 10 : 0,
      bounceRate: visits.size ? Math.round((single / visits.size) * 100) : 0,
    };
  }

  const DAY = 86400000;
  const HOUR = 3600000;
  const mondayOf = (d) => startOfDay(d, (d.getDay() + 6) % 7);
  const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY) + 1;

  /* A date box gives yyyy-mm-dd. Anything that is not a real day is refused. */
  function parseDay(text) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
    if (!parts) return null;
    const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
    return date.getFullYear() === Number(parts[1]) && date.getMonth() === Number(parts[2]) - 1 && date.getDate() === Number(parts[3]) ? date : null;
  }

  /* The first and last day a choice covers, or null when chosen dates cannot be read. */
  function rangeFor(preset, now = new Date(), chosen = {}) {
    const today = startOfDay(now);
    if (preset === 'custom') {
      if ((chosen.from && !parseDay(chosen.from)) || (chosen.to && !parseDay(chosen.to))) return null;
      const picked = [parseDay(chosen.from), parseDay(chosen.to)].filter(Boolean).sort((x, y) => x - y);
      if (!picked.length) return null;
      const clamp = (d) => (d > today ? today : d);
      return { from: clamp(picked[0]), to: clamp(picked[picked.length - 1]) };
    }
    if (preset === 'today') return { from: today, to: today };
    if (preset === 'yesterday') return { from: startOfDay(now, 1), to: startOfDay(now, 1) };
    if (preset === 'week') return { from: mondayOf(today), to: today };
    if (preset === 'month') return { from: new Date(today.getFullYear(), today.getMonth(), 1), to: today };
    return { from: startOfDay(now, (Number(preset) || 30) - 1), to: today };
  }

  /* Which ways a period can be broken up. A single day is shown hour by hour. */
  function groupsFor(from, to) {
    const length = daysBetween(from, to);
    if (length <= 1) return ['hour'];
    return ['day', ...(length > 7 ? ['week'] : []), ...(length > 31 ? ['month'] : [])];
  }

  const startOfGroup = {
    hour: (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()),
    day: (d) => startOfDay(d),
    week: mondayOf,
    month: (d) => new Date(d.getFullYear(), d.getMonth(), 1),
  };
  const nextGroup = {
    hour: (d) => new Date(d.getTime() + HOUR),
    day: (d) => startOfDay(d, -1),
    week: (d) => startOfDay(d, -7),
    month: (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1),
  };

  function seriesOf(views, { from, until, now, group }) {
    const held = new Map();
    views.forEach((v) => {
      const key = startOfGroup[group](new Date(v.at)).getTime();
      if (!held.has(key)) held.set(key, []);
      held.get(key).push(v);
    });
    const end = Math.min(until.getTime() - 1, now.getTime());
    const points = [];
    for (let at = startOfGroup[group](from); at.getTime() <= end; at = nextGroup[group](at)) {
      const { visitors, views: seen, bounceRate } = totals(held.get(at.getTime()) || []);
      /* A week or month cut off by the period is dated from the period's first day. */
      points.push({ date: at < from ? from : at, visitors, views: seen, bounceRate });
    }
    return points;
  }

  function summarise(all, { now = new Date(), days = 30, from, to, group } = {}) {
    const first = from ? startOfDay(from) : startOfDay(now, days - 1);
    const last = startOfDay(to || now);
    const until = startOfDay(last, -1);
    const between = (start, end) => all.filter((v) => { const at = new Date(v.at); return at >= start && at < end; });
    const views = between(first, until);
    const sum = totals(views);
    const before = totals(between(startOfDay(first, daysBetween(first, last)), first));
    const change = {};
    ['visitors', 'views', 'perVisitor', 'bounceRate'].forEach((k) => {
      change[k] = before[k] ? Math.round(((sum[k] - before[k]) / before[k]) * 100) : null;
    });
    const allowed = groupsFor(first, last);
    const used = allowed.includes(group) ? group : allowed[0];
    return {
      ...sum, change, group: used, series: seriesOf(views, { from: first, until, now, group: used }),
      pages: ranked(views, 'path'), sources: ranked(views, 'source'), countries: ranked(views, 'country'),
      devices: ranked(views, 'device'), browsers: ranked(views, 'browser'),
    };
  }

  const ONLINE_GAP = 5 * 60 * 1000;
  const online = (views, now = new Date()) => unique(views.filter((v) => now - new Date(v.at) <= ONLINE_GAP && new Date(v.at) <= now), 'visitor');

  /* Made-up traffic for the design preview. The same day always gives the same figures. */
  function sample(now, bookIds) {
    let seed = 20261;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const pick = (choices) => {
      let roll = random() * choices.reduce((n, [, weight]) => n + weight, 0);
      return (choices.find(([, weight]) => (roll -= weight) < 0) || choices[0])[0];
    };
    const pages = [['/', 30], ['/books', 18], ['/authors', 5], ['/cart', 6], ['/checkout', 3], ['/info/shipping', 2], ['/info/publishing', 2],
      ...bookIds.slice(0, 12).map((id, i) => [`/book/${id}`, 12 - i])];
    const views = [];
    for (let back = 179; back >= 0; back -= 1) {
      const people = 14 + Math.floor(random() * 12) + Math.floor((179 - back) / 12);
      for (let n = 0; n < people; n += 1) {
        const phone = random() < 0.68;
        const who = {
          visitor: `s${Math.floor(random() * 2500)}`, visit: `s${back}-${n}`,
          country: pick([['India', 82], ['United States', 6], ['United Arab Emirates', 4], ['United Kingdom', 3], ['Singapore', 2], ['Canada', 2], ['Australia', 1]]),
          source: pick([['Direct', 40], ['google.com', 32], ['instagram.com', 16], ['facebook.com', 6], ['x.com', 3], ['wa.me', 3]]),
          device: phone ? 'Mobile' : pick([['Desktop', 8], ['Tablet', 1]]),
        };
        who.browser = pick([['Chrome', 72], ['Safari', 12], ['Edge', 7], ['Firefox', 4], ['Samsung Internet', 5]]);
        const start = startOfDay(now, back).getTime() + Math.floor(random() * 86400000);
        const length = pick([[1, 45], [2, 25], [3, 18], [5, 12]]);
        for (let i = 0; i < length; i += 1) {
          const at = new Date(start + i * 45000);
          if (at <= now) views.push({ at: at.toISOString(), path: i ? pick(pages) : pick([['/', 55], [pick(pages), 45]]), ...who });
        }
      }
    }
    return views;
  }

  const api = { KEY, cleanPath, countryOf, deviceOf, browserOf, load, track, summarise, online, sample, brandOf, rangeFor, groupsFor };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.IFAnalytics = api;

  /* On the store, count the first page and every move after it. The admin is not counted. */
  const counted = () => !root.document.body.hasAttribute('data-admin') && !/[?&]preview=1(&|$)/.test(root.location.search);
  const record = () => {
    if (!counted()) return;
    let storage = null;
    try { storage = root.localStorage; } catch { return; }
    const view = track(storage, {
      path: root.location.hash, search: root.location.search, referrer: root.document.referrer, host: root.location.host,
      ua: root.navigator.userAgent, touch: root.navigator.maxTouchPoints > 1, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (view && /^https?:$/.test(root.location.protocol)) send(JSON.stringify(view));
  };
  /* A static host has no collector. Once it says so, this tab stops calling it. */
  const OFF = 'if-analytics-off';
  const send = (body) => {
    try { if (root.sessionStorage.getItem(OFF)) return; } catch { /* blocked storage: send anyway */ }
    root.fetch('/api/collect', { method: 'POST', body, keepalive: true })
      .then((response) => { if (response.status === 404 || response.status === 405) root.sessionStorage.setItem(OFF, '1'); })
      .catch(() => { /* offline or blocked: the view is simply not counted */ });
  };
  record();
  root.addEventListener('hashchange', record);
})(typeof window !== 'undefined' ? window : globalThis);
