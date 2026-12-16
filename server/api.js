/* The addresses under /api: the store sends views to one, the admin signs in and reads the figures. */
'use strict';

const { viewFrom, isBot } = require('./collect.js');
const { buildReport } = require('./report.js');

const COOKIE = 'if_admin';
const BODY_LIMIT = 4096;
const VIEWS_A_MINUTE = 120;

class TooLarge extends Error {}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      /* The rest is read and dropped, so the answer can still be delivered. */
      if (size <= BODY_LIMIT) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > BODY_LIMIT) { reject(new TooLarge()); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(undefined); }
    });
    req.on('error', reject);
  });
}

function send(res, status, data, headers = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, { 'Cache-Control': 'no-store', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers });
  res.end(body);
}

const cookieOf = (req) => (new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || '') || [])[1];

/* A browser names the page a request came from. Another site's page is refused. */
function foreign(req) {
  if (!req.headers.origin) return false;
  try { return new URL(req.headers.origin).host !== req.headers.host; } catch { return true; }
}

function createApi({ store, auth, sample = null, log = console.error }) {
  let minute = 0;
  let seen = new Map();
  /* Kept in memory and never saved, only to slow a flood from one place. */
  const flooding = (who) => {
    const current = Math.floor(Date.now() / 60000);
    if (current !== minute) { minute = current; seen = new Map(); }
    seen.set(who, (seen.get(who) || 0) + 1);
    return seen.get(who) > VIEWS_A_MINUTE;
  };
  const cookie = (req, value, seconds) => `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${seconds}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  const routes = {
    'POST /api/collect': async (req, res) => {
      if (flooding(req.socket.remoteAddress)) { send(res, 429); return; }
      const body = await readJson(req);
      if (isBot(req.headers['user-agent'])) { send(res, 204); return; }
      const view = viewFrom(body, req.headers);
      if (!view) { send(res, 400, { error: 'Not a page view' }); return; }
      await store.add(view);
      send(res, 204);
    },
    'POST /api/session': async (req, res) => {
      const body = await readJson(req);
      const who = req.socket.remoteAddress;
      if (auth.locked(who)) { send(res, 429, { error: 'Too many tries. Wait 15 minutes.' }); return; }
      const token = auth.signIn(body && body.password, who);
      if (!token) { send(res, 401, { error: 'Wrong password' }); return; }
      send(res, 204, undefined, { 'Set-Cookie': cookie(req, token, auth.lifetime / 1000) });
    },
    'DELETE /api/session': async (req, res) => send(res, 204, undefined, { 'Set-Cookie': cookie(req, '', 0) }),
    'GET /api/report': async (req, res, query) => {
      if (!auth.check(cookieOf(req))) { send(res, 401, { error: 'Sign in to see the figures' }); return; }
      const now = new Date();
      const report = await buildReport({
        store, now, from: query.get('from'), to: query.get('to'), group: query.get('group'), extra: sample ? sample(now) : [],
      });
      if (!report) { send(res, 400, { error: 'Those dates cannot be read' }); return; }
      send(res, 200, { ...report, sample: Boolean(sample) });
    },
  };

  return async function api(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) {
      const known = Object.keys(routes).some((key) => key.endsWith(` ${url.pathname}`));
      send(res, known ? 405 : 404);
      return;
    }
    if (req.method !== 'GET' && foreign(req)) { send(res, 403); return; }
    try {
      await route(req, res, url.searchParams);
    } catch (error) {
      if (error instanceof TooLarge) { send(res, 413); return; }
      log(`${req.method} ${url.pathname} failed: ${error.message}`);
      send(res, 503, { error: 'The figures are not available right now' });
    }
  };
}

module.exports = { createApi };
