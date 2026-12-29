import { activity } from '../../db/schema.ts';
import type { Tx } from './catalogue-state.ts';
import type { StaffMember } from './staff-auth.ts';

/* Written in the same transaction as the change, so nothing can happen without being recorded. */
export async function logActivity(tx: Tx, person: StaffMember, what: string, subject = ''): Promise<void> {
  await tx.insert(activity).values({ staffId: person.id, who: person.name, what, subject });
}
