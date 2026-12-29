/* The team: who can sign in, what each role may do, and two-step sign-in. Only an owner reaches this, except a person's own name. */
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../db/client.ts';
import { authors, roles, staff, staffSessions } from '../../db/schema.ts';
import { logActivity } from './activity.ts';
import type { Tx } from './catalogue-state.ts';
import { ApiError } from './errors.ts';
import { sendMail } from './mail.ts';
import type { StaffMember } from './staff-auth.ts';

/* What a role made in the admin may be given. Staff, settings and the activity log stay with owners. */
export const GRANTABLE = [
  'overview', 'orders.view', 'orders.fulfil', 'orders.manage', 'orders.refund', 'payments.view', 'payments.record', 'sales.view', 'inventory.view', 'inventory.move',
  'books.view', 'books.edit', 'reviews', 'offers', 'content', 'submissions', 'messages', 'customers', 'trade', 'print', 'royalties',
] as const;

const personName = z.string().trim().min(1, 'Enter a name').max(60);
export const InviteInput = z.object({ name: personName, email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address')), role: z.string(), authorId: z.string().optional() });
export const StaffChange = z.object({ role: z.string(), active: z.boolean(), twoStep: z.boolean() }).partial().refine((c) => Object.keys(c).length === 1, 'Change one thing at a time');
export const NameInput = z.object({ name: personName });
export const RoleInput = z.object({ label: z.string().trim().min(3, 'Give the role a name of 3 to 30 characters').max(30), permissions: z.array(z.enum(GRANTABLE)).min(1, 'Choose at least one thing this role can do') });

/* Changes to the team happen one at a time, so two owners cannot remove each other and leave nobody. */
const lockTeam = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('team', 0))`);

async function roleNamed(tx: Tx, key: string) {
  const [role] = await tx.select().from(roles).where(eq(roles.key, key));
  if (!role) throw new ApiError('invalid', 'Choose a role from the list.', 422);
  return role;
}

export async function inviteStaff(input: z.infer<typeof InviteInput>, person: StaffMember): Promise<void> {
  const role = await database().transaction(async (tx) => {
    await lockTeam(tx);
    const found = await roleNamed(tx, input.role);
    let authorId: string | null = null;
    if (input.role === 'author') {
      const [author] = await tx.select({ id: authors.id }).from(authors).where(eq(authors.id, input.authorId ?? ''));
      if (!author) throw new ApiError('invalid', 'Choose which author this is.', 422);
      authorId = author.id;
    }
    const added = await tx.insert(staff).values({ name: input.name, email: input.email, role: input.role, authorId }).onConflictDoNothing().returning({ id: staff.id });
    if (!added.length) throw new ApiError('taken', 'That email is already on the team.', 409);
    await logActivity(tx, person, `Invited as ${found.label}`, input.name);
    return found;
  });
  await sendMail({
    to: input.email, subject: 'You can now sign in to the Inked Feather admin',
    text: `Hello ${input.name},\n\n${person.name} has added you to the Inked Feather team as ${role.label}.\n\nTo sign in, open the admin at /admin on the Inked Feather website and enter this email address. We will send you a code each time.`,
  }).catch((error: unknown) => console.error('The invitation email could not be sent:', error));
}

export async function changeStaff(id: string, change: z.infer<typeof StaffChange>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    await lockTeam(tx);
    const [member] = await tx.select().from(staff).where(eq(staff.id, id));
    if (!member) throw new ApiError('not_found', 'That person is not on the team.', 404);
    const leavesOwners = member.role === 'owner' && member.active && ((change.role !== undefined && change.role !== 'owner') || change.active === false);
    if (leavesOwners && !await tx.$count(staff, and(eq(staff.role, 'owner'), eq(staff.active, true), ne(staff.id, id)))) throw new ApiError('invalid', 'There must be at least one owner.', 409);
    let what = '';
    if (change.role !== undefined) {
      const role = await roleNamed(tx, change.role);
      if (change.role === 'author' && !member.authorId) throw new ApiError('invalid', 'An author sign-in is made from the invite form, by choosing which author it is.', 422);
      await tx.update(staff).set({ role: change.role }).where(eq(staff.id, id));
      what = `Changed role to ${role.label}`;
    } else if (change.active !== undefined) {
      await tx.update(staff).set({ active: change.active }).where(eq(staff.id, id));
      what = change.active ? 'Switched on' : 'Switched off';
    } else {
      /* Turning it off forgets the authenticator, which is also how a lost phone is dealt with. */
      await tx.update(staff).set({ twoStep: change.twoStep, totpSecret: null, totpLastStep: null }).where(eq(staff.id, id));
      what = `Turned two-step sign-in ${change.twoStep ? 'on' : 'off'}`;
    }
    if (change.active === false || change.twoStep !== undefined) await tx.delete(staffSessions).where(eq(staffSessions.staffId, id));
    await logActivity(tx, person, what, member.name);
  });
}

export async function renameSelf({ name }: z.infer<typeof NameInput>, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    await tx.update(staff).set({ name }).where(eq(staff.id, person.id));
    await logActivity(tx, person, `Changed their name to ${name}`, 'Your profile');
  });
}

export async function addRole({ label, permissions }: z.infer<typeof RoleInput>, person: StaffMember): Promise<void> {
  /* A name in Hindi leaves no Latin letters to make a key from. */
  const latin = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const key = `custom-${latin || crypto.randomUUID().slice(0, 8)}`;
  await database().transaction(async (tx) => {
    await lockTeam(tx);
    const [same] = await tx.select({ key: roles.key }).from(roles).where(sql`lower(${roles.label}) = lower(${label}) or ${roles.key} = ${key}`);
    if (same) throw new ApiError('taken', 'A role with that name already exists.', 409);
    await tx.insert(roles).values({ key, label, permissions: [...new Set(permissions)] });
    await logActivity(tx, person, 'Created role', label);
  });
}

export async function removeRole(key: string, person: StaffMember): Promise<void> {
  await database().transaction(async (tx) => {
    await lockTeam(tx);
    const role = await roleNamed(tx, key);
    if (role.builtIn) throw new ApiError('invalid', 'A built in role cannot be removed.', 422);
    if (await tx.$count(staff, eq(staff.role, key))) throw new ApiError('invalid', 'Someone still has this role. Give them another role first.', 409);
    await tx.delete(roles).where(eq(roles.key, key));
    await logActivity(tx, person, 'Removed role', role.label);
  });
}
