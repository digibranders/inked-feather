/* Shared by the customer and order tests: the sample shop on a test database, and small ways to act as a customer. */
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { database } from '../db/client.ts';
import { roles, staff } from '../db/schema.ts';
import { seed } from '../db/seed.ts';
import { readLocalMail, type SentMail } from '../lib/server/mail.ts';
import { openSession, requestCode, verifyCode, visitorFromToken, type Contact, type Visitor } from '../lib/server/customer-auth.ts';
import type { StaffMember } from '../lib/server/staff-auth.ts';

export async function freshShop(): Promise<void> {
  await freshDatabase();
  await seed();
  /* The shop only sells an e-book that has a file. */
  await database().execute(sql`insert into files (kind, name, storage_key, mime, bytes, private, book_id, linked)
    select 'ebook', 'book.epub', 'none-' || book_id || '.epub', 'application/epub+zip', 1, true, book_id, true from editions where format = 'ebook' and active`);
}

/* Puts the shelves back and forgets every customer and order, which is much quicker than building the shop again. */
export async function forgetCustomers(): Promise<void> {
  const db = database();
  await db.execute(sql`delete from stock_moves where reason <> 'opening'`);
  /* Children before parents. "truncate ... cascade" would empty the shelves too, because stock moves point at orders. */
  for (const table of ['credit_notes', 'invoices', 'document_counters', 'royalty_payouts', 'royalty_rates', 'royalty_accounts', 'print_runs', 'trade_orders', 'submissions', 'page_views', 'stock_alerts', 'customer_records', 'reviews', 'notices', 'refunds', 'returns', 'shipments', 'gateway_events', 'payments', 'messages', 'orders', 'customer_sessions', 'sign_in_codes', 'users']) {
    await db.execute(sql`delete from ${sql.identifier(table)}`);
  }
  await db.execute(sql`update stock s set reserved = 0, on_hand = (select coalesce(sum(change), 0) from stock_moves m where m.edition_id = s.edition_id and m.warehouse_id = s.warehouse_id)`);
}

/* The sample staff, with what each may do, as if they were signed in. */
export async function staffByRole(): Promise<(role: string) => StaffMember> {
  const powers = new Map((await database().select().from(roles)).map((r) => [r.key, r.permissions]));
  const people = new Map((await database().select().from(staff)).map((p) => [p.role, { id: p.id, name: p.name, email: p.email, role: p.role, roleLabel: p.role, permissions: powers.get(p.role) ?? [], authorId: p.authorId }]));
  return (role) => {
    const person = people.get(role);
    assert.ok(person, `there is a sample ${role}`);
    return person;
  };
}

export const email = (value: string): Contact => ({ kind: 'email', value });
export const phone = (value: string): Contact => ({ kind: 'phone', value });

export const mailTo = async (to: string): Promise<SentMail[]> => (await readLocalMail(500)).filter((m) => m.to === to);

export async function codeFor(contact: Contact): Promise<string> {
  const [latest] = await mailTo(contact.kind === 'phone' ? `+91 ${contact.value}` : contact.value);
  const code = latest?.subject.match(/^\d{6}/)?.[0];
  assert.ok(code, `a code was sent to ${contact.value}`);
  return code;
}

export async function signIn(contact: Contact, current?: string): Promise<{ token: string; visitor: Visitor }> {
  await database().execute(sql`delete from sign_in_codes where target = ${contact.value}`);
  await requestCode(contact, 'here');
  const { token } = await verifyCode(contact, await codeFor(contact), current);
  return { token, visitor: await visitorFromToken(token) };
}

/* ---- ordering ---- */
export const HOME = { line1: '12 Hill Road, Bandra', line2: '', landmark: '', city: 'Mumbai', state: 'Maharashtra', pincode: '400050' };
export const BUYER = { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210' };
/* Rs 449 on paper and Rs 749 bound in the sample shop, with copies in all four warehouses. */
export const BOOK = 'attar';

export async function guest(): Promise<Visitor> {
  return visitorFromToken((await openSession()).token);
}

export const basket = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  requestKey: crypto.randomUUID(), lines: [{ bookId: BOOK, format: 'paperback', qty: 2 }], contact: BUYER, address: HOME, paymentMethod: 'COD', ...extra,
});

export async function shelf(bookId = BOOK, format = 'paperback', warehouse = 'bom'): Promise<{ onHand: number; reserved: number; moves: number }> {
  const { rows } = await database().execute<{ on_hand: number; reserved: number; moves: string }>(sql`
    select s.on_hand, s.reserved, (select coalesce(sum(change), 0) from stock_moves m where m.edition_id = s.edition_id and m.warehouse_id = s.warehouse_id) as moves
    from stock s join editions e on e.id = s.edition_id where e.book_id = ${bookId} and e.format = ${format}::book_format and s.warehouse_id = ${warehouse}`);
  const row = rows[0];
  assert.ok(row, 'that shelf exists');
  return { onHand: row.on_hand, reserved: row.reserved, moves: Number(row.moves) };
}

export async function setShelf(copies: number, warehouse?: string, bookId = BOOK, format = 'paperback'): Promise<void> {
  await database().execute(sql`
    insert into stock_moves (edition_id, warehouse_id, change, reason)
    select s.edition_id, s.warehouse_id, ${copies} - (s.on_hand - s.reserved), 'corrected' from stock s join editions e on e.id = s.edition_id
    where e.book_id = ${bookId} and e.format = ${format}::book_format and (${warehouse ?? null}::text is null or s.warehouse_id = ${warehouse ?? null})`);
  await database().execute(sql`
    update stock s set on_hand = ${copies} + s.reserved from editions e
    where e.id = s.edition_id and e.book_id = ${bookId} and e.format = ${format}::book_format and (${warehouse ?? null}::text is null or s.warehouse_id = ${warehouse ?? null})`);
}
