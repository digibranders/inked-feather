/* The contact form, the feedback tab and the newsletter. All of them show in the admin under Messages. */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { messages, newsletter, notices } from '../../db/schema.ts';
import { countOnly, tidyEmail } from './customer-auth.ts';
import { EMAIL_PROBLEM, refuse, type Fields } from './customer-details.ts';
import { sendWaitingNotices, siteUrl } from './customer-notices.ts';
import { alertShop } from './staff-alerts.ts';
import { lock, unlock } from './secrets.ts';

export const MESSAGE_TOPICS = ['Order or delivery', 'Returns and refunds', 'Books and authors', 'Trade and bulk orders', 'Something else'];
export const FEEDBACK_TOPICS = ['Finding books', 'Cart and checkout', 'Delivery', 'Reading and e-books', 'Something else'];

const text = z.string().trim().catch('');
const Contact = z.object({ name: text, email: text, topic: text, text });
const Feedback = z.object({ rating: z.number().int().min(1).max(5).nullable().catch(null), topic: text, text, email: text, page: text });
const between = (value: string, least: number, most: number): boolean => value.length >= least && value.length <= most;

const keep = (row: typeof messages.$inferInsert, ip: string): Promise<void> => database().transaction(async (tx) => {
  await countOnly(tx, `${row.kind}:${row.email || ip}`, ip);
  await tx.insert(messages).values(row);
  if (row.kind === 'contact') await alertShop(tx, 'staff_message', { subject: `New message from ${row.name}: ${row.topic}`, lines: [row.body ?? '', 'Reply from the admin so the answer is kept with the message.'], page: 'inbox' });
});

export async function sendContact(input: unknown, ip: string): Promise<void> {
  const m = Contact.parse(input);
  const email = tidyEmail(m.email);
  const fields: Fields = {};
  if (!between(m.name, 2, 80)) fields.name = 'Enter your name.';
  if (!email) fields.email = EMAIL_PROBLEM;
  if (!MESSAGE_TOPICS.includes(m.topic)) fields.topic = 'Choose what it is about.';
  if (!between(m.text, 10, 1000)) fields.text = 'Write at least a sentence (10 to 1000 characters).';
  refuse(fields);
  await keep({ kind: 'contact', name: m.name, email, topic: m.topic, body: m.text }, ip);
}

export async function sendFeedback(input: unknown, ip: string): Promise<void> {
  const m = Feedback.parse(input);
  const email = tidyEmail(m.email);
  const fields: Fields = {};
  if (m.rating === null) fields.rating = 'Choose how it was, from 1 to 5.';
  if (!FEEDBACK_TOPICS.includes(m.topic)) fields.topic = 'Choose what it is about.';
  if (m.text.length > 1000) fields.text = 'Keep it under 1000 characters.';
  if (m.email && !email) fields.email = 'Enter an email such as name@example.com, or leave it empty.';
  refuse(fields);
  await keep({ kind: 'feedback', email, topic: m.topic, rating: m.rating, body: [m.text, m.page && `Sent from ${m.page.slice(0, 120)}`].filter(Boolean).join('\n\n') }, ip);
}

/* ---- newsletter ---- */

/* An address joins only when its owner opens the link sent to it, so nobody can sign up someone else.
   The link holds the address encrypted, with the moment it was asked for, so an old one cannot undo a later choice. */
const LINK_DAYS = 14;
const linkFor = (email: string, askedAt: Date): string => `${siteUrl()}/api/shop/newsletter/confirm?${new URLSearchParams({ key: lock(Buffer.from(JSON.stringify(['newsletter', email, askedAt.getTime()]))) })}`;
const KeyShape = z.tuple([z.literal('newsletter'), z.string(), z.number()]);

export async function joinNewsletter(input: unknown, ip: string): Promise<void> {
  const email = tidyEmail(z.object({ email: z.unknown() }).catch({ email: '' }).parse(input).email);
  if (!email) refuse({ email: EMAIL_PROBLEM });
  await database().transaction(async (tx) => {
    await countOnly(tx, `newsletter:${email}`, ip);
    const askedAt = new Date();
    /* Someone already on the list stays on it. The answer is the same, so nobody can find out who is. */
    const [asked] = await tx.insert(newsletter).values({ email, createdAt: askedAt })
      .onConflictDoUpdate({ target: newsletter.email, set: { createdAt: askedAt, confirmedAt: null, leftAt: null }, setWhere: sql`${newsletter.confirmedAt} is null or ${newsletter.leftAt} is not null` }).returning({ email: newsletter.email });
    if (!asked) return;
    await tx.insert(notices).values({
      channel: 'email', recipient: email, template: 'newsletter_confirm', subject: 'Confirm your email for the Inked Feather newsletter',
      body: `Hello,\n\nOpen this link to join our newsletter:\n${linkFor(email, askedAt)}\n\nIf you did not ask for this, ignore this email and you will not be added.\n\nInked Feather`,
    });
  });
  await sendWaitingNotices();
}

export async function confirmNewsletter(key: string): Promise<boolean> {
  let parsed: z.infer<typeof KeyShape>;
  try {
    parsed = KeyShape.parse(JSON.parse(unlock(key).toString()));
  } catch { return false; }
  const [, email, askedAt] = parsed;
  if (Date.now() - askedAt > LINK_DAYS * 86_400_000) return false;
  const joined = await database().update(newsletter).set({ confirmedAt: sql`coalesce(${newsletter.confirmedAt}, now())` })
    .where(and(eq(newsletter.email, email), isNull(newsletter.leftAt), eq(newsletter.createdAt, new Date(askedAt)))).returning({ email: newsletter.email });
  return joined.length > 0;
}
