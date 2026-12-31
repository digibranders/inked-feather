import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError } from './errors.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface SentMail extends Mail {
  at: string;
}

const BREVO = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

/* "temporary" means the same email may well go through later. */
export class MailError extends ApiError {
  readonly temporary: boolean;
  constructor(detail: string, temporary: boolean) {
    super('email_unavailable', 'We could not send the email just now. Please try again in a moment.', 503);
    this.name = 'MailError';
    this.temporary = temporary;
    console.error(`Email not sent: ${detail}`);
  }
}

async function sendThroughBrevo({ to, subject, text }: Mail): Promise<void> {
  const { BREVO_API_KEY: key, MAIL_FROM: from, MAIL_FROM_NAME: name, MAIL_REPLY_TO: replyTo } = process.env;
  /* The sender address must be one that Brevo has verified. */
  if (!key || !from) throw new MailError('BREVO_API_KEY and MAIL_FROM are not both set', false);
  let response: Response;
  try {
    response = await fetch(BREVO, {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store',
      headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: { email: from, name: name || 'Inked Feather' }, to: [{ email: to }], subject, textContent: text, ...(replyTo ? { replyTo: { email: replyTo } } : {}) }),
    });
  } catch (error) {
    throw new MailError(`Brevo did not answer: ${String(error)}`, true);
  }
  if (!response.ok) throw new MailError(`Brevo answered ${response.status}: ${(await response.text()).slice(0, 300)}`, response.status === 429 || response.status >= 500);
}

/* On this computer, emails are written to a folder and shown at /dev/mail. A live server must never do this. */
export const localMail = (): boolean => process.env.MAIL_MODE === 'local' && !process.env.VERCEL;
/* The comment inside the path tells the build not to pack this folder, or the whole project, into the server. */
const folder = (): string => join(/* turbopackIgnore: true */ process.env.MAIL_FOLDER ?? join(process.cwd(), '.mail'));

export async function sendMail(mail: Mail): Promise<void> {
  if (!localMail()) return sendThroughBrevo(mail);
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
