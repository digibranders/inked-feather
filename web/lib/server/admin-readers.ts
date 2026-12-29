/* The admin's Customers and Messages screens: notes, blocking, replies and the newsletter list. */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { customerRecords, messages, newsletter, notices, orders } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import type { Tx } from './customer-auth.ts';
import { sendWaitingNotices } from './customer-notices.ts';
import { ApiError } from './errors.ts';
import { can, type StaffMember } from './staff-auth.ts';

type Reader = ReturnType<typeof database> | Tx;
export interface AdminMessage {
  id: string; kind: 'contact' | 'feedback'; name: string; email: string; topic: string; text: string; rating: number | null;
  status: 'new' | 'answered' | 'closed'; reply: string; createdAt: string;
}
export interface AdminSubscriber { email: string; confirmed: boolean; at: string }
/* "blocked" is the reason, or empty when they may order. */
export interface AdminCustomer { id: string; name: string; phone: string; email: string; note: string; blocked: string }

const gone = (what: string): ApiError => new ApiError('not_found', `That ${what} is no longer there. Reload the page.`, 404);
const known = (id: string, what: string): string => {
  if (!z.uuid().safeParse(id).success) throw gone(what);
  return id;
};

/* ---- messages ---- */
export async function adminMessages(person: StaffMember, db: Reader): Promise<AdminMessage[]> {
  if (!can(person, 'messages')) return [];
  const rows = await db.select().from(messages).orderBy(sql`${messages.repliedAt} is null and ${messages.closedAt} is null desc`, desc(messages.createdAt)).limit(1000);
  return rows.map((m) => ({
    id: m.id, kind: m.kind, name: m.name, email: m.email, topic: m.topic, text: m.body, rating: m.rating,
    status: m.repliedAt ? 'answered' : m.closedAt ? 'closed' : 'new', reply: m.reply ?? '', createdAt: m.createdAt.toISOString(),
  }));
}

async function openMessage(tx: Tx, id: string) {
  const [message] = await tx.select().from(messages).where(eq(messages.id, known(id, 'message'))).for('update');
  if (!message) throw gone('message');
  if (message.repliedAt) throw new ApiError('answered', 'Someone has already answered this message.', 409);
  return message;
}

const quoted = (text: string): string => text.split('\n').map((line) => `> ${line}`).join('\n');
export const ReplyInput = z.object({ reply: z.string().trim().min(1, 'Write a reply first.').max(2000, 'Keep the reply under 2,000 characters.') });
export async function replyToMessage(id: string, { reply }: z.infer<typeof ReplyInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const message = await openMessage(tx, id);
    if (!message.email) throw new ApiError('no_email', 'They left no email address, so there is nowhere to send a reply.', 409);
    await tx.update(messages).set({ reply, repliedAt: new Date(), repliedBy: person.id }).where(eq(messages.id, id));
    await tx.insert(notices).values({
      channel: 'email', recipient: message.email, template: 'reply', subject: `Re: ${message.topic || 'your message'}`,
      body: `Hello${message.name ? ` ${message.name.split(' ')[0]}` : ''},\n\n${reply}\n\nInked Feather\n\nYou wrote to us:\n${quoted(message.body)}`,
    });
    await logActivity(tx, person, 'Answered a message', message.name || message.email);
  });
  await sendWaitingNotices();
}

export async function closeMessage(id: string, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const message = await openMessage(tx, id);
    if (message.closedAt) return;
    await tx.update(messages).set({ closedAt: new Date() }).where(eq(messages.id, id));
    await logActivity(tx, person, 'Closed a message without a reply', message.name || message.topic);
  });
}

/* ---- newsletter ---- */
export async function adminNewsletter(person: StaffMember, db: Reader): Promise<AdminSubscriber[]> {
  if (!can(person, 'messages')) return [];
  const rows = await db.select().from(newsletter).where(isNull(newsletter.leftAt)).orderBy(desc(newsletter.createdAt)).limit(10_000);
  return rows.map((n) => ({ email: n.email, confirmed: n.confirmedAt !== null, at: (n.confirmedAt ?? n.createdAt).toISOString() }));
}

export const LeaveInput = z.object({ email: z.string() });
export async function leaveNewsletter({ email }: z.infer<typeof LeaveInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const left = await tx.update(newsletter).set({ leftAt: new Date() }).where(and(eq(newsletter.email, email), isNull(newsletter.leftAt))).returning({ email: newsletter.email });
    if (left.length) await logActivity(tx, person, 'Took someone off the newsletter', email);
  });
}

/* ---- customers ---- */
export async function adminCustomers(person: StaffMember, db: Reader): Promise<AdminCustomer[]> {
  if (!can(person, 'customers')) return [];
  const rows = await db.select().from(customerRecords).orderBy(desc(customerRecords.updatedAt));
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, note: r.note, blocked: r.blockedAt ? r.blockedReason : '' }));
}

/* The customer is named by one of their orders, so nobody can be blocked who has never ordered. */
async function keep(orderId: string, change: Partial<typeof customerRecords.$inferInsert>, person: StaffMember, what: string): Promise<void> {
  await database().transaction(async (tx) => {
    const [who] = await tx.select({ name: orders.name, phone: orders.phone, email: orders.email }).from(orders).where(eq(orders.id, orderId));
    if (!who) throw gone('customer');
    await tx.insert(customerRecords).values({ ...who, ...change }).onConflictDoUpdate({ target: customerRecords.phone, set: { ...who, ...change } });
    await logActivity(tx, person, what, who.name);
  });
}

export const NoteInput = z.object({ note: z.string().trim().max(500, 'Keep the note under 500 characters.') });
export const noteCustomer = (orderId: string, { note }: z.infer<typeof NoteInput>, person: StaffMember): Promise<void> => keep(orderId, { note }, person, 'Saved a note about a customer');

export const BlockInput = z.object({ reason: z.string().trim().min(3, 'Write a short reason. Only staff see it.').max(200, 'Keep the reason under 200 characters.') });
export const blockCustomer = (orderId: string, { reason }: z.infer<typeof BlockInput>, person: StaffMember): Promise<void> => keep(orderId, { blockedAt: new Date(), blockedReason: reason }, person, `Blocked from ordering: ${reason}`);

export async function allowCustomer(id: string, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    const [who] = await tx.update(customerRecords).set({ blockedAt: null, blockedReason: '' }).where(eq(customerRecords.id, known(id, 'customer'))).returning({ name: customerRecords.name });
    if (!who) throw gone('customer');
    await logActivity(tx, person, 'Allowed to order again', who.name);
  });
}
