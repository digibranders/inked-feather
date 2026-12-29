/* Adds a real staff member: npm run staff:add -- name@example.com "Full Name" owner */
import { z } from 'zod';
import { closeDatabase, database } from './client.ts';
import { staff } from './schema.ts';

const [email, name, role] = process.argv.slice(2);
const person = z.object({ email: z.email().toLowerCase(), name: z.string().trim().min(1).max(60), role: z.string().min(1) }).safeParse({ email, name, role });
if (!person.success) {
  console.error('Use: npm run staff:add -- name@example.com "Full Name" role');
  process.exitCode = 1;
} else {
  const added = await database().insert(staff).values(person.data).onConflictDoNothing().returning({ id: staff.id });
  console.log(added.length ? `${person.data.name} can now sign in.` : 'That email is already on the team.');
  await closeDatabase();
}
