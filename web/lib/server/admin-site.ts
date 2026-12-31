/* Offers, store pages, the home page, delivery settings and warehouses. */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { authors, books, editions, offers, settings, stock, warehouses } from '../../db/schema.ts';
import { INFO_PAGES } from '../info-pages.ts';
import { logActivity } from './activity.ts';
import { SLUG } from './admin-books.ts';
import { indiaDay, type Tx } from './catalogue-state.ts';
import { ApiError } from './errors.ts';
import { stateNamed } from './pincodes.ts';
import type { StaffMember } from './staff-auth.ts';

const setValue = (tx: Tx, key: string, value: unknown) => tx.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });

export const OfferInput = z.object({
  kind: z.enum(['percent', 'amount', 'delivery']),
  rate: z.number().min(0).max(0.9).default(0),
  amount: z.number().int().min(0).max(100_000).default(0),
  minOrder: z.number().int('The minimum order is a whole number of rupees, or 0').min(0).max(1_000_000).default(0),
  subject: z.string().trim().max(40).default(''),
  firstOrder: z.boolean().default(false),
  active: z.boolean(),
  endsOn: z.union([z.iso.date(), z.literal('')]).default(''),
  promote: z.boolean().default(false),
  isNew: z.boolean().default(false),
}).refine((o) => o.kind !== 'percent' || Math.round(o.rate * 100) >= 1, 'Percent off must be from 1 to 90').refine((o) => o.kind !== 'amount' || o.amount >= 1, 'Enter the rupees off as a whole number');

export async function saveOffer(code: string, input: z.infer<typeof OfferInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('offers', 0))`);
    const [old] = await tx.select().from(offers).where(eq(offers.code, code));
    if (old && input.isNew) throw new ApiError('taken', 'That code already exists.', 409);
    if (!old && !input.isNew) throw new ApiError('not_found', 'That code is no longer there.', 404);
    if (input.active && input.endsOn && input.endsOn < indiaDay(new Date())) throw new ApiError('invalid', 'That code has ended. Create a new one.', 422);
    if (old?.promote && !input.active) {
      const others = await tx.$count(offers, and(ne(offers.code, code), eq(offers.active, true)));
      throw new ApiError('invalid', others ? 'The website is showing this offer. Show another one first, then turn this off.' : 'The website is showing this offer and there is no other. Make a new one first.', 409);
    }
    if (input.promote && !input.active) throw new ApiError('invalid', 'Turn the code on before showing it on the website.', 422);
    if (input.subject && input.subject !== old?.genre && !await tx.$count(books, eq(books.genre, input.subject))) throw new ApiError('invalid', 'There are no books in that subject.', 422);
    const promote = input.promote || Boolean(old?.promote);
    if (promote) await tx.update(offers).set({ promote: false }).where(ne(offers.code, code));
    const row = {
      kind: input.kind, percent: input.kind === 'percent' ? Math.round(input.rate * 100) : null, amountPaise: input.kind === 'amount' ? input.amount * 100 : null, minOrderPaise: input.minOrder * 100,
      genre: input.subject || null, firstOrderOnly: input.firstOrder, active: input.active, promote,
      /* The last day counts in full, in India. */
      endsAt: input.endsOn ? new Date(`${input.endsOn}T23:59:59.999+05:30`) : null,
    };
    if (old) await tx.update(offers).set(row).where(eq(offers.code, code)); else await tx.insert(offers).values({ code, ...row });
    await logActivity(tx, person, !old ? 'Created code' : old.active !== input.active ? `Turned code ${input.active ? 'on' : 'off'}` : promote && !old.promote ? 'Showed code on the website' : 'Changed code', code);
  });
}

export const PageInput = z.object({ title: z.string().trim().min(1, 'Give the page a heading').max(80), body: z.string().trim().min(1, 'Write some text').max(6000) });
const pageKey = (slug: string): string => {
  if (!(INFO_PAGES as readonly string[]).includes(slug)) throw new ApiError('not_found', 'There is no page with that address.', 404);
  return `page:${slug}`;
};

export async function savePage(slug: string, input: z.infer<typeof PageInput>, person: StaffMember): Promise<void> {
  const key = pageKey(slug);
  await database().transaction(async (tx) => {
    await setValue(tx, key, { id: slug, ...input });
    await logActivity(tx, person, 'Published page', input.title);
  });
}
export async function resetPage(slug: string, person: StaffMember): Promise<void> {
  const key = pageKey(slug);
  await database().transaction(async (tx) => {
    await tx.delete(settings).where(eq(settings.key, key));
    await logActivity(tx, person, 'Put back the standard text', slug);
  });
}

const shelf = z.array(SLUG).max(8, 'A shelf can hold up to 8 books');
export const HomeInput = z.object({
  featured: z.union([SLUG, z.literal('')]).default(''),
  picks: shelf.default([]),
  collections: z.array(z.object({ title: z.string().trim().min(3, 'Give each shelf a name of 3 to 40 characters').max(40), ids: shelf.min(2, 'Each extra shelf needs at least 2 books') })).max(3).default([]),
});

export async function saveHome(input: z.infer<typeof HomeInput>, person: StaffMember): Promise<void> {
  const wanted = [...new Set([input.featured, ...input.picks, ...input.collections.flatMap((c) => c.ids)].filter(Boolean))];
  await database().transaction(async (tx) => {
    const live = wanted.length ? await tx.select({ id: books.id }).from(books).innerJoin(authors, eq(authors.id, books.authorId)).where(and(inArray(books.id, wanted), eq(books.state, 'live'), eq(authors.state, 'live'))) : [];
    if (live.length !== wanted.length) throw new ApiError('invalid', 'The home page can only show live books.', 422);
    await setValue(tx, 'home', input);
    await logActivity(tx, person, 'Changed the home page', 'Home page');
  });
}

const zone = z.array(z.string().regex(/^[1-9]$/)).min(1, 'Every warehouse needs at least one pincode area').max(9);
const cutoff = z.string().regex(/^(12 noon|([1-9]|1[0-2]) (am|pm))$/, 'Write cut-off times like 2 pm or 12 noon');
export const SettingsInput = z.object({
  shippingFee: z.number({ error: 'Delivery fee is a whole number of rupees, or 0' }).int().min(0).max(10_000),
  freeFrom: z.number({ error: 'Free delivery level is a whole number of rupees' }).int().min(0).max(1_000_000),
  /* Left out, what was saved before stays. */
  codLimit: z.number({ error: 'Cash on delivery limit is a whole number of rupees, or 0 for none' }).int().min(0).max(1_000_000).optional(),
  tds: z.number({ error: 'Tax deducted is from 0 to 30 percent' }).min(0).max(30, 'Tax deducted is from 0 to 30 percent'),
  gstin: z.string().trim().toUpperCase().refine((v) => !v || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(v), 'That GSTIN does not have the 15-character format'),
  address: z.string().trim().max(200),
  /* Where the shop's own alerts go. None means the owners. Left out, what was saved before stays. */
  alerts: z.array(z.string().trim().toLowerCase().pipe(z.email('Write each alert address like name@example.com'))).max(5, 'Send alerts to 5 addresses at most').optional(),
  zones: z.record(z.string(), zone),
  cutoff: z.record(z.string(), cutoff),
});

const lockWarehouses = (tx: Tx) => tx.select().from(warehouses).where(eq(warehouses.active, true)).orderBy(warehouses.id).for('update');

export async function saveSettings(input: z.infer<typeof SettingsInput>, person: StaffMember): Promise<void> {
  const digits = Object.values(input.zones).flat();
  if (new Set(digits).size !== digits.length) throw new ApiError('invalid', 'A pincode’s first digit can belong to only one warehouse.', 422);
  await database().transaction(async (tx) => {
    const places = await lockWarehouses(tx);
    if (places.length !== Object.keys(input.zones).length || places.some((w) => !input.zones[w.id] || !input.cutoff[w.id])) throw new ApiError('changed', 'The list of warehouses has changed. Reload this page and try again.', 409);
    for (const w of places) await tx.update(warehouses).set({ zones: input.zones[w.id], cutoff: input.cutoff[w.id] }).where(eq(warehouses.id, w.id));
    const [delivery] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'delivery'));
    const codLimitPaise = input.codLimit === undefined ? (delivery?.value as { codLimitPaise?: number } | undefined)?.codLimitPaise : input.codLimit * 100;
    await setValue(tx, 'delivery', { feePaise: input.shippingFee * 100, freeFromPaise: input.freeFrom * 100, ...(codLimitPaise === undefined ? {} : { codLimitPaise }) });
    const [before] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'business'));
    const alerts = input.alerts ?? (before?.value as { alerts?: string[] } | undefined)?.alerts ?? [];
    await setValue(tx, 'business', { tds: input.tds, gstin: input.gstin, address: input.address, alerts });
    await logActivity(tx, person, 'Saved settings', 'Settings');
  });
}

export const WarehouseInput = z.object({
  id: z.string().regex(/^[a-z]{2,4}$/, 'The short code is 2 to 4 letters'), city: z.string().trim().min(2, 'Enter the city').max(40),
  state: z.string().transform(stateNamed).refine(Boolean, 'Enter the full name of the state, such as Tamil Nadu'), zones: zone, cutoff,
});

export async function addWarehouse(input: z.infer<typeof WarehouseInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const places = await lockWarehouses(tx);
    const clash = input.zones.find((d) => places.some((w) => w.zones.includes(d)));
    if (clash) throw new ApiError('invalid', `Pincodes starting with ${clash} already belong to another warehouse. Free that digit first.`, 409);
    const added = await tx.insert(warehouses).values({ ...input, sortOrder: places.length }).onConflictDoNothing().returning({ id: warehouses.id });
    if (!added.length) throw new ApiError('taken', 'A warehouse with that short code already exists.', 409);
    const printed = await tx.select({ id: editions.id }).from(editions).where(ne(editions.format, 'ebook'));
    if (printed.length) await tx.insert(stock).values(printed.map((e) => ({ editionId: e.id, warehouseId: input.id }))).onConflictDoNothing();
    await logActivity(tx, person, 'Added a warehouse', input.city);
  });
}
