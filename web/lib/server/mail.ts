import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface SentMail extends Mail {
  at: string;
}

/* On this computer, emails are written to a folder and shown at /dev/mail. A live server must never do this. */
export const localMail = (): boolean => process.env.MAIL_MODE === 'local' && !process.env.VERCEL;
/* The comment inside the path tells the build not to pack this folder, or the whole project, into the server. */
const folder = (): string => join(/* turbopackIgnore: true */ process.env.MAIL_FOLDER ?? join(process.cwd(), '.mail'));

export async function sendMail(mail: Mail): Promise<void> {
  if (!localMail()) throw new Error('No email service is set up');
  await mkdir(/* turbopackIgnore: true */ folder(), { recursive: true });
  const at = new Date().toISOString();
  await writeFile(join(/* turbopackIgnore: true */ folder(), `${at.replace(/[:.]/g, '-')}-${crypto.randomUUID()}.json`), JSON.stringify({ ...mail, at } satisfies SentMail));
}

export async function readLocalMail(limit = 20): Promise<SentMail[]> {
  if (!localMail()) return [];
  const names = await readdir(/* turbopackIgnore: true */ folder()).catch(() => [] as string[]);
  const latest = names.filter((name) => name.endsWith('.json')).sort().reverse().slice(0, limit);
  return Promise.all(latest.map(async (name) => JSON.parse(await readFile(join(/* turbopackIgnore: true */ folder(), name), 'utf8')) as SentMail));
}
