/* Visits to the shop, counted without cookies, names, addresses or IPs. The browser half is site/js/analytics.js. */
import { and, gte, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { pageViews } from '../../db/schema.ts';
import { ApiError } from './errors.ts';
import { dayAfter, readDates, startOfDay } from './reports.ts';
import { can, type StaffMember } from './staff-auth.ts';

const BOTS = /bot\b|bot\/|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python-requests/i;
/* Used only when the hosting provider does not name the country. */
const ZONES: Readonly<Record<string, string>> = {
  'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Dubai': 'AE', 'Asia/Singapore': 'SG', 'Asia/Kathmandu': 'NP', 'Asia/Dhaka': 'BD', 'Asia/Colombo': 'LK', 'Asia/Karachi': 'PK',
  'Europe/London': 'GB', 'Europe/Berlin': 'DE', 'Europe/Paris': 'FR', 'Europe/Amsterdam': 'NL', 'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU',
};
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

const browserOf = (ua: string): string => (/Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera'
  : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Other');
/* An iPad describes itself as a Mac, and only its touch screen gives it away. */
const deviceOf = (ua: string, touch: boolean): string => (/iPhone|iPod|Android.*Mobile|Windows Phone/.test(ua) ? 'Mobile' : /iPad|Android/.test(ua) || (touch && /Macintosh/.test(ua)) ? 'Tablet' : 'Desktop');
const countryOf = (code: string | null, timezone: string): string => {
  const known = code && /^[A-Z]{2}$/.test(code) && code !== 'XX' ? code : ZONES[timezone];
  return (known && regions.of(known)) || 'Unknown';
};
/* No search words and no order numbers. */
const cleanPath = (path: string): string => (path.split(/[?#]/)[0] ?? '/').replace(/(.)\/+$/, '$1').replace(/^\/order\/.+$/, '/order/[id]').slice(0, 80);

const View = z.object({
  visitor: z.string().regex(/^[a-z0-9]{4,16}$/), visit: z.string().regex(/^[a-z0-9]{4,16}$/), path: z.string().startsWith('/').max(500),
  source: z.string().max(100).regex(/^(Direct|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i), touch: z.boolean().catch(false), timezone: z.string().max(60).catch(''),
});
/* False when it was not a visit by a person. */
export async function recordView(input: unknown, { agent, country }: { agent: string; country: string | null }): Promise<boolean> {
  const read = View.safeParse(input);
  if (!agent || BOTS.test(agent) || !read.success) return false;
  const { visitor, visit, path, source, touch, timezone } = read.data;
  await database().insert(pageViews).values({ visitor, visit, path: cleanPath(path), source, country: countryOf(country, timezone), device: deviceOf(agent, touch), browser: browserOf(agent) });
  return true;
}

/* Kept in memory and never saved, only to slow a flood from one place. */
const VIEWS_A_MINUTE = 120;
const seen = { minute: 0, counts: new Map<string, number>() };
export function flooding(ip: string): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== seen.minute) { seen.minute = minute; seen.counts = new Map(); }
  const count = (seen.counts.get(ip) ?? 0) + 1;
  seen.counts.set(ip, count);
  return count > VIEWS_A_MINUTE;
}

/* ---- the report ---- */
type Group = 'hour' | 'day' | 'week' | 'month';
interface Totals { visitors: number; views: number; perVisitor: number; bounceRate: number }
interface Ranked { name: string; visitors: number; views: number }
export interface VisitReport {
  summary: Totals & { change: Record<keyof Totals, number | null>; group: Group; series: { date: string; visitors: number; views: number; bounceRate: number }[]; pages: Ranked[]; sources: Ranked[]; countries: Ranked[]; devices: Ranked[]; browsers: Ranked[] };
  online: number; sample: false;
}
const COLUMNS = { pages: pageViews.path, sources: pageViews.source, countries: pageViews.country, devices: pageViews.device, browsers: pageViews.browser } as const;
const within = (from: string, until: string): SQL | undefined => and(gte(pageViews.createdAt, startOfDay(from)), lt(pageViews.createdAt, startOfDay(until)));

async function totalsFor(where: SQL | undefined): Promise<Totals> {
  const { rows } = await database().execute<{ visitors: number; views: number; visits: number; single: number }>(sql`
    select count(distinct visitor)::int as visitors, count(*)::int as views, count(distinct visit)::int as visits,
      (select count(*)::int from (select 1 from ${pageViews} where ${where} group by visit having count(*) = 1) s) as single from ${pageViews} where ${where}`);
  const { visitors = 0, views = 0, visits = 0, single = 0 } = rows[0] ?? {};
  return { visitors, views, perVisitor: visitors ? Math.round((views / visitors) * 10) / 10 : 0, bounceRate: visits ? Math.round((single / visits) * 100) : 0 };
}

export async function visitReport(person: StaffMember, input: { from: string; to: string; group: string | null }): Promise<VisitReport> {
  if (!can(person, 'sales.view')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  const { from, to } = readDates(input);
  const until = dayAfter(to);
  const length = Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000);
  const allowed: Group[] = length === 1 ? ['hour'] : ['day', ...(length > 7 ? ['week' as const] : []), ...(length > 31 ? ['month' as const] : [])];
  const group = allowed.find((g) => g === input.group) ?? allowed[0] ?? 'day';
  const db = database();
  const now = await totalsFor(within(from, until));
  const before = await totalsFor(within(dayAfter(from, -length), from));
  const change = (key: keyof Totals): number | null => (before[key] ? Math.round(((now[key] - before[key]) / before[key]) * 100) : null);
  const ranked = async (column: (typeof COLUMNS)[keyof typeof COLUMNS]): Promise<Ranked[]> => (await db.select({ name: column, visitors: sql<number>`count(distinct ${pageViews.visitor})::int`, views: sql<number>`count(*)::int` }).from(pageViews)
    .where(within(from, until)).groupBy(column).orderBy(sql`2 desc, 3 desc, 1`).limit(100));
  /* The group's name and step come from the list above, never from the address. Empty hours and days are filled in, up to now. */
  const { rows: series } = await db.execute<{ date: string; visitors: number; views: number; bounceRate: number }>(sql`
    with v as (select date_trunc(${group}::text, created_at at time zone 'Asia/Kolkata') as slot, visitor, visit from ${pageViews} where ${within(from, until)}),
      single as (select slot, count(*) filter (where n = 1) as alone, count(*) as visits from (select slot, visit, count(*) as n from v group by slot, visit) x group by slot),
      slots as (select generate_series(date_trunc(${group}::text, ${from}::date::timestamp), least(${to}::date::timestamp + interval '23 hours', now() at time zone 'Asia/Kolkata'), ('1 ' || ${group}::text)::interval) as slot)
    select to_char(greatest(slots.slot, ${from}::date::timestamp), 'YYYY-MM-DD"T"HH24:MI:SS"+05:30"') as date, count(distinct v.visitor)::int as visitors, count(v.visitor)::int as views,
      coalesce(round(max(single.alone) * 100.0 / max(single.visits)), 0)::int as "bounceRate"
    from slots left join v on v.slot = slots.slot left join single on single.slot = slots.slot group by slots.slot order by slots.slot`);
  const [online] = await db.select({ n: sql<number>`count(distinct ${pageViews.visitor})::int` }).from(pageViews).where(gte(pageViews.createdAt, new Date(Date.now() - 5 * 60_000)));
  return {
    summary: {
      ...now, change: { visitors: change('visitors'), views: change('views'), perVisitor: change('perVisitor'), bounceRate: change('bounceRate') }, group, series,
      pages: await ranked(COLUMNS.pages), sources: await ranked(COLUMNS.sources), countries: await ranked(COLUMNS.countries), devices: await ranked(COLUMNS.devices), browsers: await ranked(COLUMNS.browsers),
    },
    online: online?.n ?? 0, sample: false,
  };
}
