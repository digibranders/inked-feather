/* Customers: a session for every visitor who needs one, and sign-in with a one-time code by email or text message.
   An email or mobile number is stored on an account only after its owner has typed the code sent to it. */
import { and, count, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { database, type Database } from '../../db/client.ts';
import { addresses, customerSessions, orders, signInCodes, users } from '../../db/schema.ts';
import { sendSms, smsReady } from './customer-sms.ts';
import { ApiError } from './errors.ts';
import { sendMail } from './mail.ts';
import { hashPrivate, hashToken, newCode, newToken, sameHash } from './secrets.ts';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export interface Contact { kind: 'email' | 'phone'; value: string }
export interface Visitor {
  sessionId: string | null;
  userId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  /* Hashes of the secret order links this browser has opened. */
  links: string[];
}
export interface Session { id: string; token: string; expiresAt: Date }

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const CODE_MINUTES = 5;
export const RESEND_SECONDS = 30;
export const MAX_TRIES = 5;
export const SESSION_DAYS = 90;
const REQUESTS_AN_HOUR_PER_TARGET = 10;
const REQUESTS_AN_HOUR_PER_ADDRESS = 30;
const purpose = 'customer' as const;

export const NOBODY: Visitor = { sessionId: null, userId: null, name: '', email: null, phone: null, links: [] };

/* ---- contacts ---- */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function tidyEmail(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text.length <= 254 && EMAIL.test(text) ? text : '';
}
export function tidyPhone(value: unknown): string {
  const digits = typeof value === 'string' ? value.replace(/\D/g, '') : '';
  /* People type +91 or a 0 in front. */
  const local = digits.replace(/^(?:91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(local) ? local : '';
}
export function readContact(text: string): Contact {
  if (text.includes('@')) {
    const value = tidyEmail(text);
    const message = 'Enter an email such as name@example.com.';
    if (!value) throw new ApiError('bad_email', message, 422, undefined, { email: message });
    return { kind: 'email', value };
  }
  const value = tidyPhone(text);
  const message = 'Enter a 10-digit Indian mobile number.';
  if (!value) throw new ApiError('bad_phone', message, 422, undefined, { phone: message });
  return { kind: 'phone', value };
}

/* ---- codes ---- */

/* One request at a time for each address and target, so the limits cannot be passed by asking all at once.
   Everything a stranger can make us send counts here: sign-in codes, and links to an order. */
export async function countRequest(tx: Tx, target: string, ip: string): Promise<{ ipHash: string }> {
  const ipHash = hashPrivate('ip', ip);
  for (const key of [`ip:${ipHash}`, `customer:${target}`]) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  const hourAgo = new Date(Date.now() - 60 * MINUTE);
  const forTarget = and(eq(signInCodes.purpose, purpose), eq(signInCodes.target, target));
  const [last] = await tx.select({ at: signInCodes.createdAt }).from(signInCodes).where(forTarget).orderBy(desc(signInCodes.createdAt)).limit(1);
  const waited = last ? (Date.now() - last.at.getTime()) / 1000 : RESEND_SECONDS;
  if (waited < RESEND_SECONDS) {
    const wait = Math.max(1, Math.ceil(RESEND_SECONDS - waited));
    throw new ApiError('too_soon', `Please wait ${wait} seconds before asking again.`, 429, wait);
  }
  const [byTarget] = await tx.select({ n: count() }).from(signInCodes).where(and(forTarget, gt(signInCodes.createdAt, hourAgo)));
  const [byAddress] = await tx.select({ n: count() }).from(signInCodes).where(and(eq(signInCodes.ipHash, ipHash), gt(signInCodes.createdAt, hourAgo)));
  if ((byTarget?.n ?? 0) >= REQUESTS_AN_HOUR_PER_TARGET || (byAddress?.n ?? 0) >= REQUESTS_AN_HOUR_PER_ADDRESS) {
    throw new ApiError('too_many', 'That was asked for too many times. Try again in an hour.', 429);
  }
  return { ipHash };
}

/* Counts a request that has no code of its own. The row can never be used to sign in. */
export async function countOnly(tx: Tx, target: string, ip: string): Promise<void> {
  const { ipHash } = await countRequest(tx, target, ip);
  await tx.insert(signInCodes).values({ purpose, target, ipHash, codeHash: hashToken(newToken()), usedAt: new Date(), expiresAt: new Date() });
}

/* A code goes out whether or not there is an account, because typing it in is also how an account begins. */
export async function requestCode(contact: Contact, ip: string): Promise<{ resendIn: number }> {
  if (contact.kind === 'phone' && !smsReady()) throw new ApiError('sms_unavailable', 'We cannot send text messages yet. Please use your email instead.', 503);
  const code = newCode();
  await database().transaction(async (tx) => {
    const { ipHash } = await countRequest(tx, contact.value, ip);
    await tx.delete(signInCodes).where(lt(signInCodes.createdAt, new Date(Date.now() - DAY)));
    await tx.insert(signInCodes).values({
      purpose, target: contact.value, ipHash, codeHash: hashPrivate(purpose, contact.value, code), expiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE),
    });
  });
  if (contact.kind === 'phone') {
    await sendSms({ phone: contact.value, text: `${code} is your Inked Feather code. It works for ${CODE_MINUTES} minutes. Do not share it with anyone.` });
  } else {
    await sendMail({
      to: contact.value,
      subject: `${code} is your Inked Feather code`,
      text: `Hello,\n\nYour code to sign in to Inked Feather is ${code}.\nIt works for ${CODE_MINUTES} minutes.\n\nIf you did not ask for it, you can ignore this email. Never share the code with anyone.`,
    });
  }
  return { resendIn: RESEND_SECONDS };
}

const codeError = (code: string, message: string, status = 400): ApiError => new ApiError(code, message, status, undefined, { code: message });

export async function verifyCode(contact: Contact, code: string, currentToken?: string): Promise<Session> {
  const db = database();
  const none = codeError('no_code', 'Ask for a new code first.');
  const [latest] = await db.select().from(signInCodes)
    .where(and(eq(signInCodes.purpose, purpose), eq(signInCodes.target, contact.value))).orderBy(desc(signInCodes.createdAt)).limit(1);
  if (!latest || latest.usedAt) throw none;
  if (latest.expiresAt <= new Date()) throw codeError('code_expired', 'That code has expired. Ask for a new one.');

  /* The try is counted before the code is compared, so guesses sent together are each counted. */
  const [tried] = await db.update(signInCodes).set({ tries: sql`${signInCodes.tries} + 1` })
    .where(and(eq(signInCodes.id, latest.id), isNull(signInCodes.usedAt), gt(signInCodes.expiresAt, new Date()), lt(signInCodes.tries, MAX_TRIES)))
    .returning({ codeHash: signInCodes.codeHash, tries: signInCodes.tries });
  if (!tried) throw codeError('too_many_tries', 'Too many wrong codes. Ask for a new one.', 429);
  if (!sameHash(tried.codeHash, hashPrivate(purpose, contact.value, code))) {
    const left = MAX_TRIES - tried.tries;
    throw codeError('wrong_code', left > 0
      ? `That code is not right. Check the message and try again. ${left} ${left === 1 ? 'try' : 'tries'} left.`
      : 'That code is not right. You have used all your tries, so ask for a new code.');
  }

  return db.transaction(async (tx) => {
    const used = await tx.update(signInCodes).set({ usedAt: new Date() }).where(and(eq(signInCodes.id, latest.id), isNull(signInCodes.usedAt))).returning({ id: signInCodes.id });
    if (!used.length) throw none;
    const userId = await accountFor(tx, contact);
    const session = await signedInSession(tx, userId, currentToken);
    await fillProfile(tx, userId, await claimOrders(tx, userId, session.id));
    return session;
  });
}

async function accountFor(tx: Tx, { kind, value }: Contact): Promise<string> {
  const now = new Date();
  const [account] = kind === 'email'
    ? await tx.insert(users).values({ email: value, emailVerifiedAt: now }).onConflictDoUpdate({ target: users.email, set: { emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` } }).returning({ id: users.id })
    : await tx.insert(users).values({ phone: value, phoneVerifiedAt: now }).onConflictDoUpdate({ target: users.phone, set: { phoneVerifiedAt: sql`coalesce(${users.phoneVerifiedAt}, now())` } }).returning({ id: users.id });
  if (!account) throw new Error('The account could not be saved');
  return account.id;
}

/* ---- sessions ---- */
const expiry = (): Date => new Date(Date.now() + SESSION_DAYS * DAY);

/* For a visitor who is not signed in. It is how a guest keeps sight of their own order. */
export async function openSession(): Promise<Session> {
  const token = newToken();
  const [made] = await database().insert(customerSessions).values({ tokenHash: hashToken(token), expiresAt: expiry() }).returning({ id: customerSessions.id, expiresAt: customerSessions.expiresAt });
  if (!made) throw new Error('The session could not be saved');
  return { id: made.id, token, expiresAt: made.expiresAt };
}

/* The visitor's own session is kept, so their guest orders stay with it, but always under a new token. */
async function signedInSession(tx: Tx, userId: string, currentToken?: string): Promise<Session> {
  await tx.delete(customerSessions).where(lt(customerSessions.expiresAt, new Date()));
  const token = newToken();
  const fresh = { tokenHash: hashToken(token), userId, expiresAt: expiry() };
  if (currentToken) {
    const mine = eq(customerSessions.tokenHash, hashToken(currentToken));
    const [kept] = await tx.update(customerSessions).set(fresh).where(and(mine, or(isNull(customerSessions.userId), eq(customerSessions.userId, userId)))).returning({ id: customerSessions.id });
    if (kept) return { id: kept.id, token, expiresAt: fresh.expiresAt };
    /* Someone else was signed in here. Their session ends. */
    await tx.delete(customerSessions).where(mine);
  }
  const [made] = await tx.insert(customerSessions).values(fresh).returning({ id: customerSessions.id });
  if (!made) throw new Error('The session could not be saved');
  return { id: made.id, token, expiresAt: fresh.expiresAt };
}

export async function visitorFromToken(token: string | undefined, links: string[] = []): Promise<Visitor> {
  if (!token) return { ...NOBODY, links };
  const [found] = await database().select({ sessionId: customerSessions.id, userId: users.id, name: users.name, email: users.email, phone: users.phone })
    .from(customerSessions).leftJoin(users, eq(users.id, customerSessions.userId))
    .where(and(eq(customerSessions.tokenHash, hashToken(token)), gt(customerSessions.expiresAt, new Date())));
  return found ? { ...found, name: found.name ?? '', links } : { ...NOBODY, links };
}

/* A visitor who keeps coming back stays signed in. */
export async function renewSession(token: string): Promise<Date | null> {
  const [renewed] = await database().update(customerSessions).set({ expiresAt: expiry() })
    .where(and(eq(customerSessions.tokenHash, hashToken(token)), gt(customerSessions.expiresAt, new Date()), lt(customerSessions.expiresAt, new Date(Date.now() + (SESSION_DAYS / 2) * DAY))))
    .returning({ expiresAt: customerSessions.expiresAt });
  return renewed?.expiresAt ?? null;
}

export async function endSession(token: string | undefined): Promise<void> {
  if (token) await database().delete(customerSessions).where(eq(customerSessions.tokenHash, hashToken(token)));
}

/* ---- guest orders join the account ---- */

/* Only through something proven: this browser's own session, or an email or number confirmed with a code.
   Answers with the orders that joined just now. */
export async function claimOrders(tx: Tx | Database, userId: string, sessionId: string | null): Promise<string[]> {
  const [person] = await tx.select({ email: users.email, phone: users.phone }).from(users).where(eq(users.id, userId));
  if (!person) return [];
  const proof: SQL[] = [];
  if (sessionId) proof.push(eq(orders.sessionId, sessionId));
  if (person.email) proof.push(eq(orders.email, person.email));
  if (person.phone) proof.push(eq(orders.phone, person.phone));
  if (!proof.length) return [];
  const joined = await tx.update(orders).set({ userId }).where(and(isNull(orders.userId), or(...proof))).returning({ id: orders.id });
  return joined.map((o) => o.id);
}

/* The name and address from a guest order start off the buyer's profile, so they are not typed twice.
   Only what is still empty is filled: anything the customer saved themselves stays as it is. */
async function fillProfile(tx: Tx, userId: string, orderIds: string[]): Promise<void> {
  if (!orderIds.length) return;
  const placed = await tx.select({ name: orders.name, email: orders.email, phone: orders.phone, address: orders.address })
    .from(orders).where(inArray(orders.id, orderIds)).orderBy(desc(orders.createdAt));
  const [latest] = placed;
  if (!latest) return;
  const unlessSaved = (column: typeof users.name | typeof users.contactEmail | typeof users.contactPhone, value: string): SQL => sql`case when ${column} = '' then ${value} else ${column} end`;
  await tx.update(users).set({
    name: unlessSaved(users.name, latest.name), contactEmail: unlessSaved(users.contactEmail, latest.email), contactPhone: unlessSaved(users.contactPhone, latest.phone),
  }).where(eq(users.id, userId));

  /* An order of e-books alone has no address. */
  const delivered = placed.find((o) => o.address);
  if (!delivered?.address) return;
  const [saved] = await tx.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, userId)).limit(1);
  if (saved) return;
  const { line1, line2, landmark, city, state, pincode } = delivered.address;
  await tx.insert(addresses).values({ userId, name: delivered.name, phone: delivered.phone, line1, line2, landmark, city, state, pincode, isDefault: true });
}
