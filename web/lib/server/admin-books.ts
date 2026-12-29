/* Saving books, authors and stock from the admin. Every change is checked here again: the browser's own checks can be skipped. */
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { authors, books, editions, files, stock, stockMoves, warehouses } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import type { Format, Tx } from './catalogue-state.ts';
import { ApiError } from './errors.ts';
import { linkFile, removeStored, unlinkFile } from './files.ts';
import { timesSold } from './library.ts';
import type { StaffMember } from './staff-auth.ts';

export const SLUG = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80);
const FORMATS = ['hardcover', 'paperback', 'ebook'] as const;
const text = (max: number) => z.string().trim().max(max);
const rupees = z.number().int('Each price must be a whole number of rupees').min(1, 'Each price must be more than 0').max(99_999);
const prices = z.partialRecord(z.enum(FORMATS), rupees);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i);
const fileUrl = z.string().regex(/^\/files\/[0-9a-f-]{36}$/);

/* The 13th digit of an ISBN is worked out from the other twelve, so a mistyped one can be caught. */
export function validIsbn(isbn: string): boolean {
  if (!/^97[89]\d{10}$/.test(isbn)) return false;
  const sum = [...isbn].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

/* A link a customer can safely be sent to: a full web address with no sign-in details in it. */
const webAddress = text(500).refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch { return false; }
}, 'Enter the full web address, starting with https://');
/* "shop" picks whose colours the button wears; left out, the shop reads it from the address. */
const outside = z.object({ url: webAddress, label: text(30).default(''), shop: z.enum(['amazon', 'flipkart', 'other']).optional() });

export const BookInput = z.object({
  title: text(120).min(1, 'Enter a title'),
  author: text(60).min(1, 'Choose an author'),
  genre: text(40).min(1, 'Choose a subject'),
  pages: z.number({ error: 'Enter the number of pages' }).int().min(1, 'Enter the number of pages').max(5000),
  year: z.number({ error: 'Enter the publication year' }).int().min(1900, 'Enter the publication year').max(2100),
  blurb: text(1200).default(''),
  publisher: text(80).optional(),
  isbn: z.string().default('').transform((v) => v.replace(/[\s-]/g, '')).refine((v) => !v || validIsbn(v), 'That ISBN is not valid: check the 13 digits'),
  hsn: z.string().regex(/^\d{4,8}$/, 'The HSN code is 4 to 8 digits'),
  sample: text(60_000).default(''),
  prices: prices.refine((p) => Object.keys(p).length > 0, 'Give at least one format a price'),
  mrps: prices.optional(),
  status: z.enum(['draft', 'live']),
  cover: fileUrl.optional(),
  spine: colour.optional(),
  stage: z.object({
    color: z.union([colour, z.literal('')]), image: z.union([fileUrl, z.literal('')]),
    scale: z.number().min(60).max(140), x: z.number().min(-60).max(60), y: z.number().min(-60).max(60),
  }).optional(),
  ebook: z.object({ id: z.uuid() }).nullish(),
  /* Left out means every edition is sold here. */
  sales: z.object({ print: outside.optional(), ebook: outside.optional() }).optional(),
  /* Copies already in each warehouse, for a new book. */
  stock: z.partialRecord(z.enum(FORMATS), z.array(z.number().int().min(0).max(100_000)).max(20)).optional(),
  savedAt: z.string().optional(),
});
export type BookInput = z.infer<typeof BookInput>;

const taken = (error: unknown, constraint: string): boolean => (error as { cause?: { constraint?: string } }).cause?.constraint === constraint;
const stale = (what: string): ApiError => new ApiError('changed', `Someone else changed this ${what} while you had it open. Close it, open it again and repeat your change.`, 409);

async function saveEditions(tx: Tx, bookId: string, input: BookInput, person: StaffMember, isNew: boolean): Promise<void> {
  const before = await tx.select().from(editions).where(eq(editions.bookId, bookId));
  const places = await tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.active, true)).orderBy(warehouses.sortOrder, warehouses.id);
  /* The form has one ISBN. It belongs to the first printed format; ISBNs the other formats already have are left alone. */
  const isbnFor = (['paperback', 'hardcover', 'ebook'] as const).find((f) => input.prices[f]);
  await tx.update(editions).set({ isbn: null }).where(and(eq(editions.bookId, bookId), eq(editions.format, isbnFor ?? 'paperback')));

  for (const format of FORMATS) {
    const price = input.prices[format];
    const old = before.find((e) => e.format === format);
    if (!price) {
      /* A format no longer sold is kept, switched off, because old orders point to it. */
      if (old) await tx.update(editions).set({ active: false }).where(eq(editions.id, old.id));
      continue;
    }
    const mrp = input.mrps ? input.mrps[format] : old?.mrpPaise ? old.mrpPaise / 100 : undefined;
    if (input.mrps && mrp && mrp < price) throw new ApiError('invalid', `The ${format} price is above its printed price (MRP).`, 422);
    const values = { pricePaise: price * 100, mrpPaise: mrp && mrp >= price ? mrp * 100 : null, active: true, ...(format === isbnFor ? { isbn: input.isbn || null } : {}) };
    const [edition] = old
      ? await tx.update(editions).set(values).where(eq(editions.id, old.id)).returning({ id: editions.id })
      : await tx.insert(editions).values({ bookId, format, ...values }).returning({ id: editions.id });
    if (format === 'ebook' || !edition || !places.length) continue;
    const opening = places.map((w, i) => ({ editionId: edition.id, warehouseId: w.id, onHand: isNew ? input.stock?.[format]?.[i] ?? 0 : 0 }));
    await tx.insert(stock).values(opening).onConflictDoNothing();
    const arrived = opening.filter((o) => o.onHand > 0);
    if (arrived.length) await tx.insert(stockMoves).values(arrived.map((o) => ({ editionId: o.editionId, warehouseId: o.warehouseId, change: o.onHand, reason: 'opening' as const, staffId: person.id })));
  }
}

/* One book, inside a transaction the caller owns. Returns stored files that are no longer needed. */
export async function writeBook(tx: Tx, id: string, input: BookInput, person: StaffMember, { mustBeNew = false } = {}): Promise<{ created: boolean; discard: string[] }> {
  const [author] = await tx.select().from(authors).where(eq(authors.name, input.author)).for('share');
  if (!author) throw new ApiError('invalid', `There is no author called "${input.author}". Add the author first.`, 422);
  const [old] = await tx.select().from(books).where(eq(books.id, id)).for('update');
  if (old && mustBeNew) throw new ApiError('taken', 'A book with that address was just added. Save again.', 409);
  if (old && input.savedAt !== old.updatedAt.toISOString()) throw stale('book');
  if (!old && input.savedAt) throw new ApiError('not_found', 'That book is no longer in the catalogue.', 404);
  if (input.status === 'live') {
    if (author.state !== 'live') throw new ApiError('invalid', 'Make the author live first, or save this book as a draft.', 422);
    const missing = [input.blurb ? '' : 'a description', input.cover || old?.coverUrl ? '' : 'a cover'].filter(Boolean);
    if (missing.length) throw new ApiError('invalid', `Add ${missing.join(' and ')} before making it live, or save it as a draft.`, 422);
  }

  const oldLook = (old?.look ?? {}) as { stage?: { image?: string } };
  const row = {
    title: input.title, authorId: author.id, genre: input.genre, blurb: input.blurb, pages: input.pages, year: input.year, hsn: input.hsn, sampleText: input.sample,
    ...(input.publisher ? { publisher: input.publisher } : {}), look: { ...(input.spine ? { spine: input.spine } : {}), ...(input.stage ? { stage: input.stage } : {}) },
    state: input.status, sales: input.sales ?? {}, ...(input.cover ? { coverUrl: input.cover } : {}),
  };
  if (old) await tx.update(books).set(row).where(eq(books.id, id));
  else await tx.insert(books).values({ id, ...row, sortOrder: 0 });
  await saveEditions(tx, id, input, person, !old);

  const discard: string[] = [];
  if (input.cover) discard.push(...await linkFile(tx, { kind: 'cover', url: input.cover, bookId: id, replaces: old?.coverUrl }));
  const image = input.stage?.image ?? '';
  if (image) discard.push(...await linkFile(tx, { kind: 'backdrop', url: image, bookId: id, replaces: oldLook.stage?.image }));
  else if (oldLook.stage?.image) discard.push(...await unlinkFile(tx, oldLook.stage.image));
  if (input.ebook) {
    const [current] = await tx.select({ id: files.id }).from(files).where(and(eq(files.bookId, id), eq(files.kind, 'ebook')));
    discard.push(...await linkFile(tx, { kind: 'ebook', url: `/files/${input.ebook.id}`, bookId: id, replaces: current ? `/files/${current.id}` : null }));
  }
  return { created: !old, discard };
}

export async function saveBook(id: string, input: BookInput, person: StaffMember): Promise<void> {
  let discard: string[] = [];
  try {
    await database().transaction(async (tx) => {
      const saved = await writeBook(tx, id, input, person);
      discard = saved.discard;
      await logActivity(tx, person, `${saved.created ? 'Added' : 'Saved'} as ${input.status === 'live' ? 'live' : 'a draft'}`, input.title);
    });
  } catch (error) {
    if (taken(error, 'editions_isbn_unique')) throw new ApiError('taken', 'Another book already has that ISBN.', 409);
    throw error;
  }
  await removeStored(discard);
}

export const ImportInput = z.object({
  books: z.array(BookInput.omit({ cover: true, spine: true, stage: true, ebook: true, stock: true }).extend({ id: SLUG, isNew: z.boolean() })).min(1).max(500),
});

/* Every row or none: a half-finished import is harder to put right than a refused one. */
export async function importBooks({ books: rows }: z.infer<typeof ImportInput>, person: StaffMember): Promise<void> {
  try {
    await database().transaction(async (tx) => {
      for (const { id, isNew, ...input } of rows) {
        const [now] = await tx.select({ look: books.look, sales: books.sales }).from(books).where(eq(books.id, id));
        const look = (now?.look ?? {}) as Pick<BookInput, 'spine' | 'stage'>;
        try {
          await writeBook(tx, id, { ...input, ...look, sales: input.sales ?? now?.sales, status: isNew ? 'draft' : input.status }, person, { mustBeNew: isNew });
        } catch (error) {
          if (taken(error, 'editions_isbn_unique')) throw new ApiError('taken', `${input.title}: another book already has that ISBN. Nothing was imported.`, 409);
          if (error instanceof ApiError) throw new ApiError(error.code, `${input.title}: ${error.message} Nothing was imported.`, error.status);
          throw error;
        }
      }
      await logActivity(tx, person, `Imported ${rows.filter((r) => r.isNew).length} new and ${rows.filter((r) => !r.isNew).length} changed books`, 'Books');
    });
  } catch (error) {
    if (taken(error, 'editions_isbn_unique')) throw new ApiError('taken', 'Two books cannot share an ISBN. Nothing was imported.', 409);
    throw error;
  }
}

export async function removeEbook(bookId: string, person: StaffMember): Promise<void> {
  let discard: string[] = [];
  await database().transaction(async (tx) => {
    const [found] = await tx.select({ id: files.id, title: books.title }).from(files).innerJoin(books, eq(books.id, files.bookId)).where(and(eq(files.bookId, bookId), eq(files.kind, 'ebook')));
    if (!found) throw new ApiError('not_found', 'That book has no e-book file.', 404);
    const buyers = await timesSold(tx, bookId);
    if (buyers) throw new ApiError('in_use', `${buyers} ${buyers === 1 ? 'reader has' : 'readers have'} bought this e-book, so its file has to stay. To stop selling it, take away the e-book price. To correct it, choose a new file.`, 409);
    discard = await unlinkFile(tx, `/files/${found.id}`);
    await logActivity(tx, person, 'Removed the e-book file', found.title);
  });
  await removeStored(discard);
}

export const AuthorInput = z.object({
  name: text(60).min(1, 'Enter the author’s name'),
  from: text(60).min(1, 'Say where they are from'),
  writes: text(60).min(1, 'Say what they write'),
  quote: text(140).default(''),
  bio: z.array(text(2000)).max(20).default([]),
  status: z.enum(['draft', 'live']),
  photo: fileUrl.optional(),
  savedAt: z.string().optional(),
});

export async function saveAuthor(id: string, input: z.infer<typeof AuthorInput>, person: StaffMember): Promise<void> {
  let discard: string[] = [];
  await database().transaction(async (tx) => {
    const [old] = await tx.select().from(authors).where(eq(authors.id, id)).for('update');
    if (old && input.savedAt !== old.updatedAt.toISOString()) throw stale('author');
    if (!old && input.savedAt) throw new ApiError('not_found', 'That author is no longer in the catalogue.', 404);
    const [same] = await tx.select({ id: authors.id }).from(authors).where(and(ne(authors.id, id), sql`lower(${authors.name}) = lower(${input.name})`));
    if (same) throw new ApiError('taken', 'Another author already has that name.', 409);
    if (input.status === 'live' && !input.photo && !old?.photoUrl) throw new ApiError('invalid', 'Add a photo before making this author live.', 422);
    if (input.status === 'draft') {
      const live = await tx.$count(books, and(eq(books.authorId, id), eq(books.state, 'live')));
      if (live) throw new ApiError('invalid', `Move their ${live} live ${live === 1 ? 'book' : 'books'} to draft before hiding this author.`, 409);
    }
    const { status, photo, savedAt: _, ...rest } = input;
    const row = { ...rest, state: status, ...(photo ? { photoUrl: photo } : {}) };
    if (old) await tx.update(authors).set(row).where(eq(authors.id, id));
    else await tx.insert(authors).values({ id, ...row });
    if (photo) discard = await linkFile(tx, { kind: 'photo', url: photo, bookId: null, replaces: old?.photoUrl });
    await logActivity(tx, person, `${old ? 'Saved' : 'Added'} author`, input.name);
  });
  await removeStored(discard);
}

export const MoveInput = z.object({
  bookId: SLUG, format: z.enum(['hardcover', 'paperback']), from: z.string(), to: z.string(),
  qty: z.number({ error: 'Enter how many copies to move' }).int('Copies are a whole number').min(1, 'Move at least 1 copy').max(100_000),
});

export async function moveStock({ bookId, format, from, to, qty }: z.infer<typeof MoveInput>, person: StaffMember): Promise<void> {
  if (from === to) throw new ApiError('invalid', 'Choose two different warehouses.', 422);
  await database().transaction(async (tx) => {
    const [found] = await tx.select({ id: editions.id, title: books.title }).from(editions).innerJoin(books, eq(books.id, editions.bookId)).where(and(eq(editions.bookId, bookId), eq(editions.format, format as Format)));
    const known = await tx.select({ id: warehouses.id, city: warehouses.city }).from(warehouses).where(eq(warehouses.active, true));
    const [start, end] = [known.find((w) => w.id === from), known.find((w) => w.id === to)];
    if (!found || !start || !end) throw new ApiError('not_found', 'That edition or warehouse was not found.', 404);
    /* Both rows are locked in the same order every time, so two moves in opposite directions cannot block each other. */
    await tx.insert(stock).values([from, to].map((warehouseId) => ({ editionId: found.id, warehouseId }))).onConflictDoNothing();
    await tx.select().from(stock).where(and(eq(stock.editionId, found.id), sql`${stock.warehouseId} in (${from}, ${to})`)).orderBy(stock.warehouseId).for('update');
    const at = (warehouseId: string) => and(eq(stock.editionId, found.id), eq(stock.warehouseId, warehouseId));
    const left = await tx.update(stock).set({ onHand: sql`${stock.onHand} - ${qty}` }).where(and(at(from), sql`${stock.onHand} - ${stock.reserved} >= ${qty}`)).returning();
    if (!left.length) throw new ApiError('not_enough', `${start.city} does not have ${qty} free ${qty === 1 ? 'copy' : 'copies'} to move.`, 409);
    await tx.update(stock).set({ onHand: sql`${stock.onHand} + ${qty}` }).where(at(to));
    await tx.insert(stockMoves).values([[from, -qty], [to, qty]].map(([warehouseId, change]) => ({ editionId: found.id, warehouseId: String(warehouseId), change: Number(change), reason: 'moved' as const, staffId: person.id })));
    await logActivity(tx, person, `Moved ${qty} ${format} ${qty === 1 ? 'copy' : 'copies'} from ${start.city} to ${end.city}`, found.title);
  });
}
