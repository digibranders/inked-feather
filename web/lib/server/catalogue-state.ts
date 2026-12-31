/* What the shop and the admin need to draw themselves, in the shape their screens already use. Prices here are in rupees. */
import { asc, desc, eq } from 'drizzle-orm';
import { database, type Database } from '../../db/client.ts';
import { activity, authors, books, editions, files, offers, orders, roles, settings, staff, stock, warehouses } from '../../db/schema.ts';
import { COD_LIMIT_PAISE } from './customer-pricing.ts';
import { adminNotices, adminOrders, type AdminNotice, type AdminOrder } from './admin-orders.ts';
import { adminCustomers, adminMessages, adminNewsletter, type AdminCustomer, type AdminMessage, type AdminSubscriber } from './admin-readers.ts';
import { adminPrintRuns, type AdminPrintRun } from './print-runs.ts';
import { adminSearches, adminWanted, type AdminSearch, type Wanted } from './reader-signals.ts';
import { adminReviews, ratingCounts, type AdminReview, type Ratings } from './reviews.ts';
import { adminRoyalties, type RoyaltyAccount } from './royalties.ts';
import type { StaffMember } from './staff-auth.ts';
import { adminSubmissions, type AdminSubmission } from './submissions.ts';
import { adminTrade, type AdminTrade } from './trade.ts';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Reader = Database | Tx;
export type Format = 'hardcover' | 'paperback' | 'ebook';
type Prices = Partial<Record<Format, number>>;

export interface EbookFile { id?: string; name: string; mime: string; size: number; url?: string }
export interface BookRecord {
  id: string; title: string; author: string; genre: string; pages: number; year: number; blurb: string; hsn: string; isbn: string; publisher: string;
  prices: Prices; mrps: Prices; stock: Partial<Record<Format, number[]>>; sample: string; status: 'draft' | 'live';
  cover?: string; spine?: string; stage?: unknown; sales?: (typeof books.$inferSelect)['sales']; ebook?: EbookFile; ratings?: Ratings; seed: number; added?: boolean; addedAt?: string; savedAt: string;
}
interface AuthorRecord {
  id: string; name: string; from: string; writes: string; quote: string; bio: string[]; status: 'draft' | 'live'; photo?: string; added?: boolean; savedAt: string;
}
interface WarehouseRecord { id: string; city: string; area: string; state: string; zones: string[]; cutoff: string; serves: string }
interface OfferRecord {
  id: string; code: string; kind: 'percent' | 'amount' | 'delivery'; rate: number; amount: number; minOrder: number; subject: string;
  firstOrder: boolean; active: boolean; endsOn: string; promote: boolean; used: number;
}
export interface SiteState {
  books: BookRecord[]; authors: AuthorRecord[]; warehouses: WarehouseRecord[]; offers: OfferRecord[];
  settings: { shippingFee: number; freeFrom: number; codLimit: number };
  home: Record<string, unknown>; pages: Record<string, unknown>;
}

const rupees = (paise: number): number => paise / 100;
/* Artwork that ships with the site is found by the book's own id, so only an uploaded picture is named. */
const uploaded = (url: string | null): string | undefined => (url && !url.startsWith('/assets/') ? url : undefined);
export const indiaDay = (date: Date): string => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

async function load(db: Reader) {
  const [bookRows, editionRows, stockRows, authorRows, warehouseRows, offerRows, settingRows, ebookRows, offerUses] = await Promise.all([
    db.select().from(books).orderBy(asc(books.sortOrder), asc(books.createdAt)),
    db.select().from(editions).where(eq(editions.active, true)),
    db.select().from(stock),
    db.select().from(authors).orderBy(asc(authors.createdAt), asc(authors.name)),
    db.select().from(warehouses).where(eq(warehouses.active, true)).orderBy(asc(warehouses.sortOrder), asc(warehouses.id)),
    db.select().from(offers).orderBy(desc(offers.createdAt)),
    db.select().from(settings),
    db.select().from(files).where(eq(files.kind, 'ebook')).orderBy(asc(files.createdAt)),
    db.select({ code: orders.offerCode, status: orders.status }).from(orders),
  ]);
  return { bookRows, editionRows, stockRows, authorRows, warehouseRows, offerRows, settingRows, ebookRows, offerUses };
}

async function fullState(db: Reader): Promise<SiteState & { business: Record<string, unknown> }> {
  const rows = await load(db);
  const authorNames = new Map(rows.authorRows.map((a) => [a.id, a.name]));
  const shelf = new Map(rows.stockRows.map((s) => [`${s.editionId}|${s.warehouseId}`, Math.max(0, s.onHand - s.reserved)]));
  const byBook = Map.groupBy(rows.editionRows, (e) => e.bookId);
  const ebooks = new Map(rows.ebookRows.filter((f) => f.bookId).map((f) => [f.bookId, f]));
  const values = new Map(rows.settingRows.map((s) => [s.key, s.value as Record<string, unknown>]));
  const uses = Map.groupBy(rows.offerUses.filter((o) => o.code && !['cancelled', 'pending_payment'].includes(o.status)), (o) => o.code);
  const delivery = values.get('delivery') as { feePaise: number; freeFromPaise: number; codLimitPaise?: number } | undefined;

  return {
    books: rows.bookRows.filter((b) => b.state !== 'archived').map((b) => {
      const sold = byBook.get(b.id) ?? [];
      const look = b.look as { spine?: string; stage?: unknown };
      const ebook = ebooks.get(b.id);
      return {
        id: b.id, title: b.title, author: authorNames.get(b.authorId) ?? '', genre: b.genre, pages: b.pages ?? 0, year: b.year ?? 0, blurb: b.blurb,
        hsn: b.hsn, isbn: sold.find((e) => e.isbn)?.isbn ?? '', publisher: b.publisher, sample: b.sampleText, status: b.state === 'live' ? 'live' as const : 'draft' as const,
        prices: Object.fromEntries(sold.map((e) => [e.format, rupees(e.pricePaise)])),
        mrps: Object.fromEntries(sold.filter((e) => e.mrpPaise).map((e) => [e.format, rupees(e.mrpPaise ?? 0)])),
        stock: Object.fromEntries(sold.filter((e) => e.format !== 'ebook').map((e) => [e.format, rows.warehouseRows.map((w) => shelf.get(`${e.id}|${w.id}`) ?? 0)])),
        cover: uploaded(b.coverUrl), spine: look.spine, stage: look.stage,
        sales: Object.keys(b.sales).length ? b.sales : undefined,
        ebook: ebook ? { id: ebook.id, name: ebook.name, mime: ebook.mime, size: ebook.bytes, url: `/files/${ebook.id}` } : undefined,
        /* Made-up books keep their made-up ratings until launch. A real book starts with none. */
        ...(b.sample ? { seed: b.sortOrder + 1 } : { seed: 0, added: true, addedAt: b.createdAt.toISOString() }),
        savedAt: b.updatedAt.toISOString(),
      };
    }),
    authors: rows.authorRows.filter((a) => a.state !== 'archived').map((a) => ({
      id: a.id, name: a.name, from: a.from, writes: a.writes, quote: a.quote, bio: a.bio, status: a.state === 'live' ? 'live' as const : 'draft' as const,
      photo: uploaded(a.photoUrl), added: a.photoUrl?.startsWith('/assets/') ? undefined : true, savedAt: a.updatedAt.toISOString(),
    })),
    warehouses: rows.warehouseRows.map(({ id, city, area, state, zones, cutoff, serves }) => ({ id, city, area, state, zones, cutoff, serves })),
    offers: rows.offerRows.map((o) => ({
      id: o.code, code: o.code, kind: o.kind, rate: (o.percent ?? 0) / 100, amount: rupees(o.amountPaise ?? 0), minOrder: rupees(o.minOrderPaise), subject: o.genre ?? '',
      firstOrder: o.firstOrderOnly, active: o.active, endsOn: o.endsAt ? indiaDay(o.endsAt) : '', promote: o.promote, used: uses.get(o.code)?.length ?? 0,
    })),
    settings: { shippingFee: rupees(delivery?.feePaise ?? 0), freeFrom: rupees(delivery?.freeFromPaise ?? 0), codLimit: rupees(delivery?.codLimitPaise ?? COD_LIMIT_PAISE) },
    home: values.get('home') ?? {},
    pages: Object.fromEntries([...values].filter(([key]) => key.startsWith('page:')).map(([key, value]) => [key.slice(5), value])),
    business: values.get('business') ?? {},
  };
}

/* Enough for the shop to know what it can sell, without publishing exact stock counts to everyone. */
const MOST_IN_A_CART = 10;

/* For everyone. Drafts, e-book files, tax details and staff are never part of this. */
export async function shopState(db: Reader = database()): Promise<SiteState> {
  const { business: _, ...state } = await fullState(db);
  const ratings = await ratingCounts(db);
  const liveAuthors = new Set(state.authors.filter((a) => a.status === 'live').map((a) => a.name));
  /* An e-book with no file cannot be handed over, so it is not offered, unless it is sold on another website. */
  const onSale = (b: SiteState['books'][number]) => ({ ...b, prices: Object.fromEntries(Object.entries(b.prices).filter(([format]) => format !== 'ebook' || b.ebook || b.sales?.ebook)) });
  const live = state.books.filter((b) => b.status === 'live' && liveAuthors.has(b.author)).map(onSale).filter((b) => Object.keys(b.prices).length > 0);
  const withBooks = new Set(live.map((b) => b.author));
  const now = indiaDay(new Date());
  return {
    ...state,
    books: live.map(({ ebook, savedAt: _saved, ...b }) => ({
      ...b, savedAt: '',
      stock: Object.fromEntries(Object.entries(b.stock).map(([format, copies]) => [format, copies.map((n) => Math.min(n, MOST_IN_A_CART))])),
      ...(ratings.has(b.id) ? { ratings: ratings.get(b.id) } : {}),
      ...(ebook ? { ebook: { name: ebook.mime === 'application/pdf' ? 'book.pdf' : 'book.epub', mime: ebook.mime, size: 0 } } : {}),
    })),
    authors: state.authors.filter((a) => withBooks.has(a.name)),
    /* A code that is not advertised is a secret between the publisher and whoever was given it. */
    offers: state.offers.filter((o) => o.active && o.promote && (!o.endsOn || o.endsOn >= now)).map((o) => ({ ...o, used: 0 })),
  };
}

export interface AdminState extends SiteState {
  business: Record<string, unknown>;
  staff: { id: string; name: string; email: string; role: string; authorId?: string; active: boolean; twoStep: boolean }[];
  roles: { key: string; label: string; permissions: string[]; custom: boolean }[];
  activity: { who: string; what: string; where: string; at: string }[];
  orders: AdminOrder[];
  notices: AdminNotice[];
  reviews: AdminReview[]; messages: AdminMessage[]; newsletter: AdminSubscriber[]; customers: AdminCustomer[]; searches: AdminSearch[]; wanted: Wanted[];
  royalties: RoyaltyAccount[]; printRuns: AdminPrintRun[]; trade: AdminTrade[]; submissions: AdminSubmission[];
}

/* For one staff member. Only an owner is told about the team, and an author sees no one else's drafts. */
export async function adminState(person: StaffMember, db: Reader = database()): Promise<AdminState> {
  const state = await fullState(db);
  const owner = person.role === 'owner';
  const [team, roleRows, log, orderList, noticeList, reviews, messages, newsletter, customers, searches, wanted, royalties, printRuns, trade, submissions] = await Promise.all([
    owner ? db.select().from(staff).orderBy(asc(staff.createdAt), asc(staff.name)) : [],
    db.select().from(roles),
    owner ? db.select().from(activity).orderBy(desc(activity.createdAt)).limit(300) : [],
    adminOrders(person, db),
    adminNotices(person, db),
    adminReviews(person, db), adminMessages(person, db), adminNewsletter(person, db), adminCustomers(person, db), adminSearches(person, db), adminWanted(person, db),
    adminRoyalties(person, db), adminPrintRuns(person, db), adminTrade(person, db), adminSubmissions(person, db),
  ]);
  if (person.role === 'author') {
    const own = state.authors.find((a) => a.id === person.authorId)?.name;
    state.books = state.books.filter((b) => b.author === own || b.status === 'live');
    state.authors = state.authors.filter((a) => a.name === own || a.status === 'live');
    state.business = {};
  }
  return {
    ...state,
    staff: team.map((p) => ({ id: p.id, name: p.name, email: p.email, role: p.role, active: p.active, twoStep: p.twoStep, ...(p.authorId ? { authorId: p.authorId } : {}) })),
    roles: roleRows.map((r) => ({ key: r.key, label: r.label, permissions: r.permissions, custom: !r.builtIn })),
    activity: log.map((a) => ({ who: a.who, what: a.what, where: a.subject, at: a.createdAt.toISOString() })),
    orders: orderList,
    notices: noticeList,
    reviews, messages, newsletter, customers, searches, wanted, royalties, printRuns, trade, submissions,
  };
}

/* Data placed inside a script. "<" is escaped so no title or name can end the script early. */
export const asScript = (name: string, value: unknown): string => `window.${name} = ${JSON.stringify(value).replace(/</g, '\\u003c')};`;
