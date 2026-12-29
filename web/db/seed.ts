/* Fills a database on this computer with the sample catalogue and staff. Safe to run again: it never overwrites. */
import { createRequire } from 'node:module';
import { sql } from 'drizzle-orm';
import { closeDatabase, database } from './client.ts';
import * as t from './schema.ts';

type Format = 'hardcover' | 'paperback' | 'ebook';
interface SampleBook {
  id: string; title: string; author: string; genre: string; pages: number; year: number; blurb: string; latest?: boolean;
  isbn?: string; publisher?: string; mrp?: number; prices: Partial<Record<Format, number>>; stock: Partial<Record<Format, number[]>>;
}
interface SampleAuthor { id: string; name: string; from: string; writes: string; quote: string; bio: string[] }
interface Sample {
  BOOKS: SampleBook[]; AUTHORS: SampleAuthor[]; FREE_SHIPPING_FROM: number; SHIPPING_FEE: number;
  OFFER: { code: string; rate: number };
  WAREHOUSES: { id: string; city: string; area: string; zones: string[]; cutoff: string; serves: string }[];
}
interface AdminModel { ROLES: Record<string, { label: string }>; PERMISSIONS: Record<string, string[]>; WAREHOUSE_STATE: Record<string, string> }

const load = createRequire(import.meta.url);
const data = load('../../site/js/data.js') as Sample;
const model = load('../../site/admin/model.js') as AdminModel;
const paise = (rupees: number): number => Math.round(rupees * 100);

const SAMPLE_STAFF = [
  ['Publisher admin', 'owner@inkedfeather.example', 'owner'],
  ['Ramesh Yadav', 'packing@inkedfeather.example', 'operations'],
  ['Leela Varghese', 'editor@inkedfeather.example', 'catalogue'],
  ['Farhan Sheikh', 'accounts@inkedfeather.example', 'accounts'],
] as const;

export function assertLocal(url = process.env.DATABASE_URL ?? ''): void {
  const host = url ? new URL(url).hostname : '';
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) throw new Error('Sample data is only for a database on this computer.');
}

type Transaction = Parameters<Parameters<ReturnType<typeof database>['transaction']>[0]>[0];

async function loadCatalogue(db: Transaction): Promise<void> {
  await db.insert(t.roles).values(Object.entries(model.ROLES).map(([key, role]) => ({
    key, label: role.label, permissions: model.PERMISSIONS[key] ?? [], builtIn: true,
  }))).onConflictDoNothing();
  await db.insert(t.authors).values(data.AUTHORS.map(({ id, name, from, writes, quote, bio }) => ({
    id, name, from, writes, quote, bio, photoUrl: `/assets/authors/${id}.webp`, state: 'live' as const,
  }))).onConflictDoNothing();
  await db.insert(t.warehouses).values(data.WAREHOUSES.map((w, sortOrder) => ({
    ...w, sortOrder, state: model.WAREHOUSE_STATE[w.id] ?? '',
  }))).onConflictDoNothing();

  const authorIds = new Map(data.AUTHORS.map((a) => [a.name, a.id]));
  for (const [sortOrder, book] of data.BOOKS.entries()) {
    const authorId = authorIds.get(book.author);
    if (!authorId) throw new Error(`${book.title} has no author record for ${book.author}`);
    const added = await db.insert(t.books).values({
      id: book.id, title: book.title, authorId, genre: book.genre, blurb: book.blurb, pages: book.pages, year: book.year,
      publisher: book.publisher, coverUrl: `/assets/covers/${book.id}.webp`, state: 'live', sample: !book.latest, sortOrder,
    }).onConflictDoNothing().returning({ id: t.books.id });
    if (!added.length) continue;
    for (const [format, price] of Object.entries(book.prices) as [Format, number][]) {
      const [edition] = await db.insert(t.editions).values({
        bookId: book.id, format, pricePaise: paise(price),
        ...(format === 'paperback' ? { isbn: book.isbn, mrpPaise: book.mrp ? paise(book.mrp) : undefined } : {}),
      }).returning({ id: t.editions.id });
      const counts = book.stock[format];
      if (!edition || !counts) continue;
      const rows = data.WAREHOUSES.map((w, i) => ({ editionId: edition.id, warehouseId: w.id, onHand: counts[i] ?? 0 }));
      await db.insert(t.stock).values(rows);
      await db.insert(t.stockMoves).values(rows.map((r) => ({ editionId: r.editionId, warehouseId: r.warehouseId, change: r.onHand, reason: 'opening' as const })));
    }
  }
  await db.insert(t.offers).values({
    code: data.OFFER.code, kind: 'percent', percent: Math.round(data.OFFER.rate * 100), firstOrderOnly: true, promote: true,
  }).onConflictDoNothing();
  await db.insert(t.settings).values([
    { key: 'delivery', value: { feePaise: paise(data.SHIPPING_FEE), freeFromPaise: paise(data.FREE_SHIPPING_FROM) } },
    { key: 'home', value: { featured: 'that-opd-patient', picks: [] } },
  ]).onConflictDoNothing();
}

export async function seed(): Promise<void> {
  assertLocal();
  await database().transaction(async (db) => {
    await loadCatalogue(db);
    await db.insert(t.staff).values(SAMPLE_STAFF.map(([name, email, role]) => ({ name, email, role }))).onConflictDoNothing();
  });
}

/* For the live site's first deployment. Loads the demo books, never staff, and only when the shop is completely empty. */
export async function fillIfNew(): Promise<boolean> {
  return database().transaction(async (db) => {
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended('fill a new shop', 0))`);
    const [place] = await db.select({ id: t.warehouses.id }).from(t.warehouses).limit(1);
    const [book] = await db.select({ id: t.books.id }).from(t.books).limit(1);
    if (place || book) return false;
    await loadCatalogue(db);
    return true;
  });
}

if (import.meta.main) {
  await seed();
  await closeDatabase();
  console.log('Sample books, stock, staff and settings are in place.');
}
