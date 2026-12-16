/* Turns what the store sends into one row to save, or null if it should not be counted.
   The visitor's address is never part of the row. */
'use strict';

const T = require('../site/js/analytics.js');

const BOTS = /bot\b|bot\/|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python-requests/i;
const ID = /^[a-z0-9]{4,16}$/;
const SOURCE = /^(Direct|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i;
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/* A hosting provider names the country it saw the request come from. Without one, the time zone is the guess. */
function countryOf(headers, timezone) {
  const code = String(headers['x-vercel-ip-country'] || headers['cf-ipcountry'] || '').toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' ? regions.of(code) : T.countryOf(timezone);
}

function viewFrom(body, headers) {
  const ua = headers['user-agent'];
  if (!ua || BOTS.test(ua) || !body || typeof body !== 'object') return null;
  const { visitor, visit, path, source, touch, timezone } = body;
  const valid = ID.test(visitor) && ID.test(visit) && typeof path === 'string' && path.startsWith('/')
    && typeof source === 'string' && source.length <= 100 && SOURCE.test(source);
  if (!valid) return null;
  return {
    visitor, visit, path: T.cleanPath(path), source, country: countryOf(headers, timezone),
    device: T.deviceOf(ua, touch === true), browser: T.browserOf(ua),
  };
}

const isBot = (ua) => BOTS.test(ua || '');

module.exports = { viewFrom, isBot };
