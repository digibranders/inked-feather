import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { freshDatabase } from './setup.ts';
import { closeDatabase, database } from '../db/client.ts';
import { activity, books, editions, files, staff, staffSessions, stock, stockMoves } from '../db/schema.ts';
import { seed } from '../db/seed.ts';
import { GRANTABLE } from '../lib/server/admin-staff.ts';
import { ROUTES, runAdmin } from '../lib/server/admin-routes.ts';
import { adminState, asScript, shopState } from '../lib/server/catalogue-state.ts';
import { keepUpload, sniff } from '../lib/server/files.ts';
import { readLocalMail } from '../lib/server/mail.ts';
import { passSecondStep, requestStaffCode, secondStepFor, staffFromToken, verifyStaffCode, type StaffMember } from '../lib/server/staff-auth.ts';
import { currentStep, totp } from '../lib/server/totp.ts';

const FOLDER = mkdtempSync(join(tmpdir(), 'inked-files-'));
process.env.FILES_FOLDER = FOLDER;
const model = createRequire(import.meta.url)('../../site/admin/model.js') as { PERMISSION_LABELS: [string, string][]; PERMISSIONS: Record<string, string[]> };

const people = new Map<string, StaffMember>();
const as = (role: string): StaffMember => people.get(role)!;
const run = (who: StaffMember, method: string, path: string, body?: unknown): Promise<void> => runAdmin(who, method, path.split('/'), async () => body);
const saved = async (id: string) => (await adminState(as('owner'))).books.find((b) => b.id === id);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const PDF = Buffer.from('%PDF-1.7 a small book');
const draft = { title: 'River Letters', author: 'Meera Raghavan', genre: 'Fiction', pages: 200, year: 2026, blurb: 'Letters sent down a river.', hsn: '4901', prices: { paperback: 299 }, status: 'draft' };

before(async () => {
  await freshDatabase();
  await seed();
  for (const p of await database().select().from(staff)) people.set(p.role, { id: p.id, name: p.name, email: p.email, role: p.role, roleLabel: p.role, permissions: model.PERMISSIONS[p.role] ?? [], authorId: null });
});
after(closeDatabase);

test('a new book is a draft first, then live for everyone with its cover', async () => {
  await run(as('catalogue'), 'PUT', 'books/river-letters', { ...draft, stock: { paperback: [5, 0, 7, 0] } });
  assert.equal((await shopState()).books.some((b) => b.id === 'river-letters'), false, 'a draft stays out of the shop');
  const book = await saved('river-letters');
  assert.deepEqual(book?.stock.paperback, [5, 0, 7, 0]);
  await assert.rejects(run(as('catalogue'), 'PUT', 'books/river-letters', { ...draft, status: 'live', savedAt: book?.savedAt }), /Add a cover/);
  const cover = await keepUpload('cover', 'c.png', PNG);
  await run(as('catalogue'), 'PUT', 'books/river-letters', { ...draft, status: 'live', cover: cover.url, mrps: { paperback: 350 }, savedAt: book?.savedAt });
  const live = (await shopState()).books.find((b) => b.id === 'river-letters');
  assert.equal(live?.cover, cover.url);
  assert.deepEqual([live?.prices.paperback, live?.mrps.paperback], [299, 350]);
  const opening = await database().select({ change: stockMoves.change }).from(stockMoves).innerJoin(editions, eq(editions.id, stockMoves.editionId)).where(eq(editions.bookId, 'river-letters'));
  assert.deepEqual(opening.map((o) => o.change).sort(), [5, 7]);
});

test('two people editing the same book cannot overwrite each other', async () => {
  const book = await saved('river-letters');
  const edit = (blurb: string) => run(as('catalogue'), 'PUT', 'books/river-letters', { ...draft, blurb, savedAt: book?.savedAt });
  await edit('First');
  await assert.rejects(edit('Second'), { code: 'changed' });
  assert.equal((await saved('river-letters'))?.blurb, 'First');
});

test('wrong details are refused with a message a person can act on', async () => {
  const save = (change: object) => run(as('catalogue'), 'PUT', 'books/another', { ...draft, title: 'Another', ...change });
  await assert.rejects(save({ prices: {} }), /at least one format/);
  await assert.rejects(save({ prices: { paperback: 0 } }), /more than 0/);
  await assert.rejects(save({ mrps: { paperback: 100 } }), /above its printed price/);
  await assert.rejects(save({ isbn: '9789347975744' }), /ISBN is not valid/);
  await assert.rejects(save({ isbn: '978-93-4797-574-5' }), /already has that ISBN/);
  await assert.rejects(save({ author: 'Nobody' }), /no author called/);
  await assert.rejects(save({ cover: '/files/../../.env.local' }), { status: 422 });
  await assert.rejects(run(as('catalogue'), 'PUT', 'books/..', draft), { status: 422 });
  assert.equal(await saved('another'), undefined);
});

test('a format taken off sale keeps its record for old orders', async () => {
  const book = await saved('salt-road');
  await run(as('catalogue'), 'PUT', 'books/salt-road', { ...book, prices: { paperback: 399 } });
  assert.deepEqual(Object.keys((await saved('salt-road'))?.prices ?? {}), ['paperback']);
  assert.equal(await database().$count(editions, eq(editions.bookId, 'salt-road')), 3);
});

test('every change needs the right role, and every permission named is a real one', async () => {
  const known = new Set<string>([...GRANTABLE, 'owner', 'self']);
  for (const route of ROUTES) {
    assert.ok(known.has(route.permission), `${route.path} uses ${route.permission}`);
    if (route.permission === 'self') continue;
    for (const role of ['operations', 'catalogue', 'accounts']) {
      if (as(role).permissions.includes(route.permission)) continue;
      await assert.rejects(run(as(role), route.method, route.path.replace(':id', 'x'), {}), { status: 403 }, `${role} must not reach ${route.method} ${route.path}`);
    }
  }
  assert.deepEqual([...GRANTABLE].sort(), model.PERMISSION_LABELS.map(([id]) => id).sort(), 'the server and the screens agree on what can be given');
});

test('moving stock cannot take copies that are not there, or that a customer has reserved', async () => {
  const move = (qty: number, from = 'bom', to = 'del') => run(as('operations'), 'POST', 'stock-moves', { bookId: 'night-ferry', format: 'paperback', from, to, qty });
  const [edition] = await database().select().from(editions).where(sql`${editions.bookId} = 'night-ferry' and ${editions.format} = 'paperback'`);
  await database().update(stock).set({ onHand: 10, reserved: 4 }).where(eq(stock.editionId, edition!.id));
  await assert.rejects(move(7), { code: 'not_enough' });
  const both = await Promise.allSettled([move(4), move(4)]);
  assert.deepEqual(both.map((b) => b.status).sort(), ['fulfilled', 'rejected']);
  const rows = await database().select().from(stock).where(eq(stock.editionId, edition!.id));
  assert.deepEqual([rows.find((r) => r.warehouseId === 'bom')?.onHand, rows.find((r) => r.warehouseId === 'del')?.onHand], [6, 14]);
  await assert.rejects(move(1, 'bom', 'bom'), /two different/);
  await assert.rejects(move(-3), { status: 422 });
});

test('an import is all or nothing', async () => {
  const row = (id: string, change = {}) => ({ ...draft, id, isNew: true, title: id, ...change });
  await assert.rejects(run(as('catalogue'), 'POST', 'import', { books: [row('import-a'), row('import-b', { author: 'Nobody' })] }), /import-b: There is no author.*Nothing was imported/);
  assert.equal(await saved('import-a'), undefined);
  await run(as('catalogue'), 'POST', 'import', { books: [row('import-a'), row('import-b', { status: 'live' })] });
  assert.equal((await saved('import-b'))?.status, 'draft', 'new books always arrive as drafts');
});

test('authors: a new name reaches their books, and a live author cannot be hidden', async () => {
  const author = (await adminState(as('owner'))).authors.find((a) => a.id === 'arjun-sen')!;
  await run(as('catalogue'), 'PUT', 'authors/arjun-sen', { ...author, name: 'Arjun K. Sen' });
  assert.equal((await saved('night-ferry'))?.author, 'Arjun K. Sen');
  const now = (await adminState(as('owner'))).authors.find((a) => a.id === 'arjun-sen')!;
  await assert.rejects(run(as('catalogue'), 'PUT', 'authors/arjun-sen', { ...now, status: 'draft' }), /live books? to draft/);
  await assert.rejects(run(as('catalogue'), 'PUT', 'authors/new-person', { name: 'meera raghavan', from: 'A', writes: 'B', status: 'draft' }), { code: 'taken' });
});

test('offers: one is shown at a time, and unadvertised codes stay private', async () => {
  await run(as('catalogue'), 'PUT', 'offers/DIWALI20', { kind: 'percent', rate: 0.2, active: true, isNew: true, promote: true });
  await run(as('catalogue'), 'PUT', 'offers/SECRET50', { kind: 'percent', rate: 0.5, active: true, isNew: true });
  assert.deepEqual((await shopState()).offers.map((o) => o.code), ['DIWALI20']);
  await assert.rejects(run(as('catalogue'), 'PUT', 'offers/DIWALI20', { kind: 'percent', rate: 0.2, active: true, isNew: true }), { code: 'taken' });
  await assert.rejects(run(as('catalogue'), 'PUT', 'offers/DIWALI20', { kind: 'percent', rate: 0.2, active: false }), /Show another one first/);
  await assert.rejects(run(as('catalogue'), 'PUT', 'offers/HUGE', { kind: 'percent', rate: 1, active: true, isNew: true }), { status: 422 });
});

test('settings, warehouses, pages and the home page', async () => {
  const state = await adminState(as('owner'));
  const settings = { shippingFee: 60, freeFrom: 600, tds: 10, gstin: '', address: 'Pune', zones: Object.fromEntries(state.warehouses.map((w) => [w.id, w.zones])), cutoff: Object.fromEntries(state.warehouses.map((w) => [w.id, w.cutoff])) };
  await assert.rejects(run(as('owner'), 'PUT', 'settings/main', { ...settings, zones: { ...settings.zones, bom: ['3', '1'] } }), /only one warehouse/);
  await run(as('owner'), 'PUT', 'settings/main', { ...settings, zones: { ...settings.zones, bom: ['3'] } });
  await run(as('owner'), 'POST', 'warehouses', { id: 'pnq', city: 'Pune', state: 'Maharashtra', zones: ['4'], cutoff: '2 pm' });
  const shop = await shopState();
  assert.deepEqual([shop.settings.shippingFee, shop.warehouses.length, shop.books[0]?.stock.paperback?.length], [60, 5, 5]);
  assert.equal('business' in shop, false, 'tax details never reach the shop');
  await run(as('catalogue'), 'PUT', 'pages/about', { title: 'Our story', body: 'We print books.' });
  await assert.rejects(run(as('catalogue'), 'PUT', 'pages/hack', { title: 'x', body: 'y' }), { status: 404 });
  await assert.rejects(run(as('catalogue'), 'PUT', 'home/main', { featured: 'import-a' }), /only show live books/);
  await run(as('catalogue'), 'PUT', 'home/main', { featured: 'salt-road', picks: ['attar'] });
  assert.equal((await shopState()).home.featured, 'salt-road');
});

test('files are judged by what they contain, replaced ones are deleted, and e-books are private', async () => {
  assert.equal(sniff('cover', Buffer.from('<svg onload=alert(1)></svg>          ')), null);
  assert.equal(sniff('ebook', PNG), null);
  await assert.rejects(keepUpload('ebook', 'book.pdf', PNG), { status: 415 });
  await assert.rejects(keepUpload('cover', 'x.png', Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)])), { status: 413 });
  const before = readdirSync(FOLDER).length;
  const save = async (change: object) => { const { cover: _c, ebook: _e, ...book } = (await saved('tide-table'))!; await run(as('catalogue'), 'PUT', 'books/tide-table', { ...book, ...change }); };
  await save({ ebook: await keepUpload('ebook', 'one.pdf', PDF) });
  await save({ ebook: await keepUpload('ebook', 'two.pdf', PDF) });
  assert.equal(readdirSync(FOLDER).length, before + 1, 'the first file is gone from storage');
  const shop = (await shopState()).books.find((b) => b.id === 'tide-table')!;
  assert.deepEqual(shop.ebook, { name: 'book.pdf', mime: 'application/pdf', size: 0 }, 'the shop knows the kind of file and no address');
  const [file] = await database().select().from(files).where(eq(files.bookId, 'tide-table'));
  assert.equal(file?.private, true);
  const other = await keepUpload('cover', 'c.png', PNG);
  await assert.rejects(save({ ebook: { id: other.id } }), { code: 'no_file' }, 'a picture cannot be attached as an e-book');
  await run(as('catalogue'), 'DELETE', 'ebooks/tide-table');
  assert.equal((await saved('tide-table'))?.ebook, undefined);
});

test('the team always keeps one owner, even when two are removed at once', async () => {
  await run(as('owner'), 'POST', 'staff', { name: 'Second Owner', email: 'Two@Example.com', role: 'owner' });
  assert.ok((await readLocalMail(50)).some((m) => m.to === 'two@example.com'), 'an invitation was sent');
  const owners = (await adminState(as('owner'))).staff.filter((p) => p.role === 'owner');
  const off = await Promise.allSettled(owners.map((p) => run(as('owner'), 'PATCH', `staff/${p.id}`, { active: false })));
  assert.deepEqual(off.map((o) => o.status).sort(), ['fulfilled', 'rejected']);
  await database().update(staff).set({ active: true });
});

test('roles made in the admin work, and owner powers cannot be handed out', async () => {
  await run(as('owner'), 'POST', 'roles', { label: 'Warehouse lead', permissions: ['inventory.view', 'inventory.move'] });
  await assert.rejects(run(as('owner'), 'POST', 'roles', { label: 'Sneaky', permissions: ['staff'] }), { status: 422 });
  await assert.rejects(run(as('owner'), 'DELETE', 'roles/owner'), /built in/);
  const packer = (await adminState(as('owner'))).staff.find((p) => p.role === 'operations')!;
  await run(as('owner'), 'PATCH', `staff/${packer.id}`, { role: 'custom-warehouse-lead' });
  await assert.rejects(run(as('owner'), 'DELETE', 'roles/custom-warehouse-lead'), /still has this role/);
  await run(as('owner'), 'PATCH', `staff/${packer.id}`, { role: 'operations' });
});

test('only an owner is told about the team, and an author sees no one else’s drafts', async () => {
  const seen = await adminState(as('catalogue'));
  assert.deepEqual([seen.staff, seen.activity], [[], []]);
  const author = await adminState({ ...as('catalogue'), role: 'author', permissions: ['own'], authorId: 'farah-qureshi' });
  assert.equal(author.books.some((b) => b.status === 'draft' && b.author !== 'Farah Qureshi'), false);
  assert.deepEqual(author.business, {});
});

test('two-step sign-in: set up once, each code works once, and guesses run out', async () => {
  const email = 'accounts@inkedfeather.example';
  const signIn = async (): Promise<string> => {
    await database().execute(sql`delete from sign_in_codes`);
    await requestStaffCode(email, 'here');
    const mail = (await readLocalMail(100)).find((m) => m.to === email)!;
    const { token, secondStep } = await verifyStaffCode(email, mail.subject.slice(0, 6));
    assert.equal(secondStep, true);
    return token;
  };
  await run(as('owner'), 'PATCH', `staff/${as('accounts').id}`, { twoStep: true });
  const token = await signIn();
  assert.equal(await staffFromToken(token), null, 'the email code alone is not enough');
  const first = await secondStepFor(token);
  assert.deepEqual(await secondStepFor(token), first, 'the key stays the same until it is used');
  const bits = [...first!.setup!.key].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const code = totp(secret, currentStep());
  await passSecondStep(token, code);
  assert.equal((await staffFromToken(token))?.email, email);
  const again = await signIn();
  assert.deepEqual(await secondStepFor(again), { setup: null }, 'the key is never shown again');
  await assert.rejects(passSecondStep(again, code), /already used/);
  const wrong = totp(secret, currentStep() + 50);
  await Promise.allSettled(Array.from({ length: 6 }, () => passSecondStep(again, wrong)));
  await assert.rejects(passSecondStep(again, totp(secret, currentStep() + 1)), { code: 'start_again' });
  const [row] = await database().select().from(staff).where(eq(staff.email, email));
  assert.equal(row?.totpSecret?.includes(first!.setup!.key), false, 'the key is stored encrypted');
  await run(as('owner'), 'PATCH', `staff/${as('accounts').id}`, { twoStep: false });
  assert.equal(await database().$count(staffSessions, eq(staffSessions.staffId, as('accounts').id)), 0, 'changing it signs them out');
});

test('authenticator codes match the published examples (RFC 6238)', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(totp(secret, Math.floor(59 / 30)), '287082');
  assert.equal(totp(secret, Math.floor(1111111109 / 30)), '081804');
});

test('every change is in the history, and a title cannot break out of the page', async () => {
  const log = await database().select().from(activity);
  assert.ok(log.some((a) => a.what === 'Added as a draft' && a.subject === 'River Letters' && a.who === 'Leela Varghese'));
  assert.equal(asScript('X', { t: '</script><script>alert(1)</script>' }).includes('</script'), false);
  assert.ok((await database().select().from(books).limit(1)).length);
});
