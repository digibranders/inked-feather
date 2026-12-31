/* Every change the admin can make, with the one permission it needs. A route without a permission cannot be written here. */
import type { z } from 'zod';
import * as catalogue from './admin-books.ts';
import * as sales from './admin-orders.ts';
import * as readers from './admin-readers.ts';
import * as site from './admin-site.ts';
import * as team from './admin-staff.ts';
import { ApiError } from './errors.ts';
import * as printing from './print-runs.ts';
import { DecideInput, decideReview } from './reviews.ts';
import * as royalties from './royalties.ts';
import { can, type StaffMember } from './staff-auth.ts';
import * as scripts from './submissions.ts';
import * as trade from './trade.ts';

interface Route {
  method: 'PUT' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  /* "self" is anyone signed in, about themselves. "owner" is owners only. */
  permission: string;
  run(person: StaffMember, id: string, body: unknown): Promise<void>;
}

function check<T extends z.ZodType>(shape: T, body: unknown): z.infer<T> {
  const result = shape.safeParse(body);
  if (result.success) return result.data;
  const first = result.error.issues[0];
  /* Our own messages start with a capital and read as sentences; Zod's defaults do not help a publisher. */
  const plain = first && !/^(Invalid|Too|Expected|Unrecognized)/.test(first.message) ? first.message : `Check this part of the form: ${first?.path.join(' ') || 'details'}`;
  throw new ApiError('invalid', plain, 422);
}
const withBody = <T extends z.ZodType>(shape: T, save: (id: string, input: z.infer<T>, person: StaffMember) => Promise<void>): Route['run'] => (person, id, body) => save(id, check(shape, body), person);
const noId = <T extends z.ZodType>(shape: T, save: (input: z.infer<T>, person: StaffMember) => Promise<void>): Route['run'] => (person, _, body) => save(check(shape, body), person);
const slug = (id: string): string => check(catalogue.SLUG, id);

export const ROUTES: readonly Route[] = [
  { method: 'PUT', path: 'books/:id', permission: 'books.edit', run: withBody(catalogue.BookInput, (id, input, person) => catalogue.saveBook(slug(id), input, person)) },
  { method: 'DELETE', path: 'ebooks/:id', permission: 'books.edit', run: (person, id) => catalogue.removeEbook(slug(id), person) },
  { method: 'POST', path: 'import', permission: 'books.edit', run: noId(catalogue.ImportInput, catalogue.importBooks) },
  { method: 'PUT', path: 'authors/:id', permission: 'books.edit', run: withBody(catalogue.AuthorInput, (id, input, person) => catalogue.saveAuthor(slug(id), input, person)) },
  { method: 'POST', path: 'stock-moves', permission: 'inventory.move', run: noId(catalogue.MoveInput, catalogue.moveStock) },
  { method: 'POST', path: 'order-steps/:id', permission: 'orders.fulfil', run: withBody(sales.StepInput, sales.stepOrder) },
  { method: 'POST', path: 'order-courier/:id', permission: 'orders.fulfil', run: (person, id) => sales.bookParcels(id, person) },
  { method: 'POST', path: 'order-parcels/:id', permission: 'orders.fulfil', run: withBody(sales.ParcelsInput, sales.shipOrder) },
  { method: 'POST', path: 'order-packing', permission: 'orders.fulfil', run: noId(sales.PackingInput, sales.packOrders) },
  { method: 'POST', path: 'order-cancel/:id', permission: 'orders.manage', run: withBody(sales.CancelInput, sales.cancelForShop) },
  { method: 'POST', path: 'return-decisions/:id', permission: 'orders.manage', run: withBody(sales.DecisionInput, sales.decideReturn) },
  { method: 'POST', path: 'return-replacements/:id', permission: 'orders.fulfil', run: withBody(sales.ReplacementInput, sales.shipReplacement) },
  { method: 'POST', path: 'return-refunds/:id', permission: 'orders.manage', run: (person, id) => sales.refundReplacement(id, person) },
  { method: 'POST', path: 'return-parcels/:id', permission: 'orders.fulfil', run: withBody(sales.ReceivedInput, sales.receiveReturn) },
  { method: 'POST', path: 'refunds/:id', permission: 'orders.refund', run: withBody(sales.RefundInput, sales.sendRefund) },
  { method: 'POST', path: 'remittances', permission: 'payments.record', run: noId(sales.RemittanceInput, sales.recordRemittance) },
  { method: 'POST', path: 'notices', permission: 'orders.manage', run: () => sales.sendAgain() },
  { method: 'POST', path: 'reviews/:id', permission: 'reviews', run: withBody(DecideInput, decideReview) },
  { method: 'POST', path: 'message-replies/:id', permission: 'messages', run: withBody(readers.ReplyInput, readers.replyToMessage) },
  { method: 'POST', path: 'message-close/:id', permission: 'messages', run: (person, id) => readers.closeMessage(id, person) },
  { method: 'POST', path: 'newsletter-leave', permission: 'messages', run: noId(readers.LeaveInput, readers.leaveNewsletter) },
  { method: 'POST', path: 'customer-notes/:id', permission: 'customers', run: withBody(readers.NoteInput, readers.noteCustomer) },
  { method: 'POST', path: 'customer-blocks/:id', permission: 'customers', run: withBody(readers.BlockInput, readers.blockCustomer) },
  { method: 'POST', path: 'customer-allow/:id', permission: 'customers', run: (person, id) => readers.allowCustomer(id, person) },
  { method: 'PUT', path: 'royalty-contracts/:id', permission: 'royalties', run: withBody(royalties.ContractInput, royalties.saveContract) },
  { method: 'POST', path: 'royalty-payouts/:id', permission: 'royalties', run: withBody(royalties.PayoutInput, royalties.recordPayout) },
  { method: 'POST', path: 'print-runs', permission: 'print', run: noId(printing.PrintInput, printing.orderPrintRun) },
  { method: 'POST', path: 'print-receipts/:id', permission: 'print', run: withBody(printing.ReceiptInput, printing.receivePrintRun) },
  { method: 'POST', path: 'print-cancel/:id', permission: 'print', run: (person, id) => printing.cancelPrintRun(id, person) },
  { method: 'POST', path: 'trade-orders', permission: 'trade', run: noId(trade.TradeInput, trade.addTrade) },
  { method: 'POST', path: 'trade-steps/:id', permission: 'trade', run: withBody(trade.TradeStepInput, trade.stepTrade) },
  { method: 'POST', path: 'trade-cancel/:id', permission: 'trade', run: (person, id) => trade.cancelTrade(id, person) },
  { method: 'POST', path: 'submissions/:id', permission: 'submissions', run: withBody(scripts.DecisionInput, scripts.decideManuscript) },
  { method: 'PUT', path: 'offers/:id', permission: 'offers', run: withBody(site.OfferInput, (id, input, person) => {
    if (!/^[A-Z0-9]{4,16}$/.test(id)) throw new ApiError('invalid', 'Use 4 to 16 letters or numbers for the code.', 422);
    return site.saveOffer(id, input, person);
  }) },
  { method: 'PUT', path: 'pages/:id', permission: 'content', run: withBody(site.PageInput, site.savePage) },
  { method: 'DELETE', path: 'pages/:id', permission: 'content', run: (person, id) => site.resetPage(id, person) },
  { method: 'PUT', path: 'home/:id', permission: 'content', run: noId(site.HomeInput, site.saveHome) },
  { method: 'PUT', path: 'settings/:id', permission: 'owner', run: noId(site.SettingsInput, site.saveSettings) },
  { method: 'POST', path: 'warehouses', permission: 'owner', run: noId(site.WarehouseInput, site.addWarehouse) },
  { method: 'POST', path: 'staff', permission: 'owner', run: noId(team.InviteInput, team.inviteStaff) },
  { method: 'PATCH', path: 'staff/:id', permission: 'owner', run: withBody(team.StaffChange, team.changeStaff) },
  { method: 'PATCH', path: 'me', permission: 'self', run: noId(team.NameInput, team.renameSelf) },
  { method: 'POST', path: 'roles', permission: 'owner', run: noId(team.RoleInput, team.addRole) },
  { method: 'DELETE', path: 'roles/:id', permission: 'owner', run: (person, id) => team.removeRole(id, person) },
];

export function allowedTo(person: StaffMember, permission: string): boolean {
  if (permission === 'self') return true;
  return permission === 'owner' ? person.role === 'owner' : can(person, permission);
}

export async function runAdmin(person: StaffMember, method: string, path: string[], body: () => Promise<unknown>): Promise<void> {
  const [kind = '', id] = path;
  const route = path.length <= 2 ? ROUTES.find((r) => r.method === method && r.path === (id === undefined ? kind : `${kind}/:id`)) : undefined;
  if (!route) throw new ApiError('not_found', 'There is nothing at that address.', 404);
  if (!allowedTo(person, route.permission)) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  await route.run(person, id ?? '', method === 'DELETE' ? undefined : await body());
}
