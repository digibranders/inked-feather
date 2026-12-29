/* Staff sign-in: a code by email, or the owner's password, then a session that ends after 12 hours. Accounts are by invitation only. */
import { randomBytes } from 'node:crypto';
import { and, count, desc, eq, gt, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { roles, signInCodes, staff, staffSessions } from '../../db/schema.ts';
import { ApiError } from './errors.ts';
import { sendMail } from './mail.ts';
import { hashPrivate, hashToken, lock, newCode, newToken, sameHash, unlock } from './secrets.ts';
import { base32, matchingStep, setupLink } from './totp.ts';

const MINUTE = 60_000;
export const CODE_MINUTES = 5;
export const RESEND_SECONDS = 30;
export const MAX_TRIES = 5;
export const SESSION_HOURS = 12;
const CODES_AN_HOUR_PER_EMAIL = 10;
const CODES_AN_HOUR_PER_ADDRESS = 30;
export const PASSWORD_TRIES = 5;
const PASSWORD_TRIES_EVERYWHERE = 30;
const PASSWORD_WAIT_MINUTES = 15;
const SHORTEST_PASSWORD = 12;

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: string;
  roleLabel: string;
  permissions: string[];
  authorId: string | null;
}

type Transaction = Parameters<Parameters<ReturnType<typeof database>['transaction']>[0]>[0];

const purpose = 'staff' as const;
const tooMany = (): ApiError => new ApiError('too_many', 'Too many codes were asked for. Try again in an hour.', 429);

/* The answer is the same whether or not the email belongs to staff, so nobody can find out who works here. */
export async function requestStaffCode(email: string, ip: string): Promise<{ resendIn: number }> {
  const db = database();
  const ipHash = hashPrivate('ip', ip);
  const code = newCode();
  const hourAgo = new Date(Date.now() - 60 * MINUTE);

  const person = await db.transaction(async (tx) => {
    /* One request at a time for each email and address, so the limits cannot be passed by asking all at once. */
    for (const key of [`ip:${ipHash}`, `staff:${email}`]) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const forEmail = and(eq(signInCodes.purpose, purpose), eq(signInCodes.target, email));
    const [last] = await tx.select({ at: signInCodes.createdAt }).from(signInCodes).where(forEmail).orderBy(desc(signInCodes.createdAt)).limit(1);
    const waited = last ? (Date.now() - last.at.getTime()) / 1000 : RESEND_SECONDS;
    if (waited < RESEND_SECONDS) {
      const wait = Math.max(1, Math.ceil(RESEND_SECONDS - waited));
      throw new ApiError('too_soon', `Please wait ${wait} seconds before asking for another code.`, 429, wait);
    }
    const [byEmail] = await tx.select({ n: count() }).from(signInCodes).where(and(forEmail, gt(signInCodes.createdAt, hourAgo)));
    const [byAddress] = await tx.select({ n: count() }).from(signInCodes).where(and(eq(signInCodes.ipHash, ipHash), gt(signInCodes.createdAt, hourAgo)));
    if ((byEmail?.n ?? 0) >= CODES_AN_HOUR_PER_EMAIL || (byAddress?.n ?? 0) >= CODES_AN_HOUR_PER_ADDRESS) throw tooMany();

    await tx.delete(signInCodes).where(lt(signInCodes.createdAt, new Date(Date.now() - 24 * 60 * MINUTE)));
    await tx.insert(signInCodes).values({
      purpose, target: email, ipHash, codeHash: hashPrivate(purpose, email, code), expiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE),
    });
    const [found] = await tx.select({ name: staff.name }).from(staff).where(and(eq(staff.email, email), eq(staff.active, true)));
    return found;
  });

  if (person) {
    await sendMail({
      to: email,
      subject: `${code} is your Inked Feather sign-in code`,
      text: `Hello ${person.name},\n\nYour code to sign in to the Inked Feather admin is ${code}.\nIt works for ${CODE_MINUTES} minutes.\n\nIf you did not ask for it, you can ignore this email. Never share the code with anyone.`,
    });
  }
  return { resendIn: RESEND_SECONDS };
}

export interface StaffSignIn {
  token: string;
  expiresAt: Date;
  /* Signed in only after the code from their authenticator app. */
  secondStep: boolean;
}

async function openSession(tx: Transaction, person: { id: string; twoStep: boolean }): Promise<StaffSignIn> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * MINUTE);
  await tx.delete(staffSessions).where(lt(staffSessions.expiresAt, new Date()));
  await tx.insert(staffSessions).values({ tokenHash: hashToken(token), staffId: person.id, expiresAt });
  return { token, expiresAt, secondStep: person.twoStep };
}

export async function verifyStaffCode(email: string, code: string): Promise<StaffSignIn> {
  const db = database();
  const wrong = new ApiError('wrong_code', 'That code is not right, or it has expired. Check it or ask for a new one.', 400);
  const [latest] = await db.select({ id: signInCodes.id }).from(signInCodes)
    .where(and(eq(signInCodes.purpose, purpose), eq(signInCodes.target, email))).orderBy(desc(signInCodes.createdAt)).limit(1);
  if (!latest) throw wrong;

  /* The try is counted before the code is compared, so guesses sent together are each counted. */
  const [tried] = await db.update(signInCodes).set({ tries: sql`${signInCodes.tries} + 1` })
    .where(and(eq(signInCodes.id, latest.id), isNull(signInCodes.usedAt), gt(signInCodes.expiresAt, new Date()), lt(signInCodes.tries, MAX_TRIES)))
    .returning({ codeHash: signInCodes.codeHash });
  if (!tried || !sameHash(tried.codeHash, hashPrivate(purpose, email, code))) throw wrong;

  return db.transaction(async (tx) => {
    const used = await tx.update(signInCodes).set({ usedAt: new Date() }).where(and(eq(signInCodes.id, latest.id), isNull(signInCodes.usedAt))).returning({ id: signInCodes.id });
    const [person] = await tx.update(staff).set({ lastSignInAt: new Date() }).where(and(eq(staff.email, email), eq(staff.active, true))).returning({ id: staff.id, twoStep: staff.twoStep });
    if (!used.length || !person) throw wrong;
    return openSession(tx, person);
  });
}

/* ---- the owner's password, kept in the server's settings (ADMIN_EMAIL and ADMIN_PASSWORD) ---- */
function ownerLogin(): { email: string; password: string } | null {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  /* Pasting a value into a settings page often leaves a line break behind. */
  const password = (process.env.ADMIN_PASSWORD ?? '').replace(/[\r\n]+$/, '');
  return email && password ? { email, password } : null;
}

export const passwordSignInOn = (): boolean => ownerLogin() !== null;

export async function verifyStaffPassword(email: string, password: string, ip: string): Promise<StaffSignIn> {
  const owner = ownerLogin();
  if (!owner) throw new ApiError('password_off', 'Signing in with a password is switched off.', 403);
  if (owner.password.length < SHORTEST_PASSWORD) {
    throw new ApiError('password_too_short', `The password set for this site is too short to be safe. Set ADMIN_PASSWORD to at least ${SHORTEST_PASSWORD} characters.`, 503);
  }
  const db = database();
  const ipHash = hashPrivate('ip', ip);
  /* No email address looks like this, so a try is never mistaken for an emailed code. */
  const target = 'password sign-in';
  const tries = and(eq(signInCodes.purpose, purpose), eq(signInCodes.target, target));

  /* The try is counted before the password is compared, so guesses sent together are each counted. */
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${target}, 0))`);
    const since = new Date(Date.now() - PASSWORD_WAIT_MINUTES * MINUTE);
    const recent = await tx.select({ at: signInCodes.createdAt, ipHash: signInCodes.ipHash }).from(signInCodes)
      .where(and(tries, gt(signInCodes.createdAt, since))).orderBy(desc(signInCodes.createdAt));
    /* A try is allowed again once the one that filled the limit is old enough. */
    const filledBy = [recent.filter((r) => r.ipHash === ipHash)[PASSWORD_TRIES - 1], recent[PASSWORD_TRIES_EVERYWHERE - 1]].flatMap((r) => (r ? [r.at.getTime()] : []));
    if (filledBy.length) {
      const seconds = Math.max(1, Math.ceil((Math.max(...filledBy) - since.getTime()) / 1000));
      const minutes = Math.ceil(seconds / 60);
      throw new ApiError('too_many', `Too many wrong tries. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, 429, seconds);
    }
    await tx.delete(signInCodes).where(and(tries, lt(signInCodes.createdAt, since)));
    await tx.insert(signInCodes).values({ purpose, target, ipHash, codeHash: '', expiresAt: new Date() });
  });

  const wrong = new ApiError('wrong_password', 'That email or password is not right.', 400);
  const same = sameHash(hashPrivate('password', email, password), hashPrivate('password', owner.email, owner.password));
  if (!same) throw wrong;

  return db.transaction(async (tx) => {
    /* The first sign-in on a new database adds the owner. Someone already on the team keeps their role, and stays out if switched off. */
    await tx.insert(roles).values({ key: 'owner', label: 'Owner', builtIn: true }).onConflictDoNothing();
    await tx.insert(staff).values({ name: 'Owner', email: owner.email, role: 'owner' }).onConflictDoNothing();
    const [person] = await tx.update(staff).set({ lastSignInAt: new Date() }).where(and(eq(staff.email, owner.email), eq(staff.active, true))).returning({ id: staff.id, twoStep: staff.twoStep });
    if (!person) throw wrong;
    await tx.delete(signInCodes).where(and(tries, eq(signInCodes.ipHash, ipHash)));
    return openSession(tx, person);
  });
}

/* Read from the database every time, so switching someone off or changing their role takes effect at once. */
export async function staffFromToken(token: string | undefined): Promise<StaffMember | null> {
  if (!token) return null;
  const [found] = await database().select({
    id: staff.id, name: staff.name, email: staff.email, role: staff.role, roleLabel: roles.label, permissions: roles.permissions, authorId: staff.authorId,
  }).from(staffSessions).innerJoin(staff, eq(staff.id, staffSessions.staffId)).innerJoin(roles, eq(roles.key, staff.role))
    .where(and(
      eq(staffSessions.tokenHash, hashToken(token)), gt(staffSessions.expiresAt, new Date()), eq(staff.active, true),
      /* Someone with two-step sign-in is not signed in until the second code is accepted. */
      or(eq(staff.twoStep, false), isNotNull(staffSessions.secondStepAt)),
    ));
  return found ?? null;
}

/* ---- the second step: a code from an authenticator app ---- */
async function halfSignedIn(token: string | undefined) {
  if (!token) return null;
  const [found] = await database().select({ tokenHash: staffSessions.tokenHash, id: staff.id, email: staff.email, secret: staff.totpSecret, lastStep: staff.totpLastStep })
    .from(staffSessions).innerJoin(staff, eq(staff.id, staffSessions.staffId))
    .where(and(eq(staffSessions.tokenHash, hashToken(token)), gt(staffSessions.expiresAt, new Date()), eq(staff.active, true), eq(staff.twoStep, true), isNull(staffSessions.secondStepAt)));
  return found ?? null;
}

export interface SecondStep {
  /* Only until the first code is accepted. After that the key is never shown again. */
  setup: { key: string; link: string } | null;
}

export async function secondStepFor(token: string | undefined): Promise<SecondStep | null> {
  const person = await halfSignedIn(token);
  if (!person) return null;
  if (person.lastStep !== null) return { setup: null };
  const secret = person.secret ? unlock(person.secret) : randomBytes(20);
  if (!person.secret) {
    /* Two tabs opening at once must be shown the same key. */
    const kept = await database().update(staff).set({ totpSecret: lock(secret) }).where(and(eq(staff.id, person.id), isNull(staff.totpSecret))).returning({ id: staff.id });
    if (!kept.length) return secondStepFor(token);
  }
  return { setup: { key: base32(secret), link: setupLink(person.email, secret) } };
}

export async function passSecondStep(token: string | undefined, code: string): Promise<void> {
  const person = await halfSignedIn(token);
  if (!person?.secret) throw new ApiError('start_again', 'Sign in again from the start.', 401);
  const [tried] = await database().update(staffSessions).set({ secondStepTries: sql`${staffSessions.secondStepTries} + 1` })
    .where(and(eq(staffSessions.tokenHash, person.tokenHash), lt(staffSessions.secondStepTries, MAX_TRIES))).returning({ tries: staffSessions.secondStepTries });
  if (!tried) {
    await endStaffSession(token);
    throw new ApiError('start_again', 'Too many wrong codes. Sign in again from the start.', 401);
  }
  const step = matchingStep(unlock(person.secret), code);
  if (step === null) throw new ApiError('wrong_code', 'That code is not right. Use the newest one in the app.', 400);
  await database().transaction(async (tx) => {
    /* Each code works once, even inside its own 30 seconds. */
    const fresh = await tx.update(staff).set({ totpLastStep: step }).where(and(eq(staff.id, person.id), or(isNull(staff.totpLastStep), lt(staff.totpLastStep, step)))).returning({ id: staff.id });
    if (!fresh.length) throw new ApiError('wrong_code', 'That code was already used. Wait for the next one.', 400);
    await tx.update(staffSessions).set({ secondStepAt: new Date() }).where(eq(staffSessions.tokenHash, person.tokenHash));
  });
}

export const can = (person: StaffMember, permission: string): boolean => person.role === 'owner' || person.permissions.includes(permission);

export async function endStaffSession(token: string | undefined): Promise<void> {
  if (token) await database().delete(staffSessions).where(eq(staffSessions.tokenHash, hashToken(token)));
}
