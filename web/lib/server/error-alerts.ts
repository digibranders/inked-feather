/* Tells a person when the server fails, so a broken checkout is not first heard of from a customer. Only the kind of error and
   where it happened are sent: the message itself can hold what a customer typed, so it stays in the server's log. */
import { sendMail } from './mail.ts';

const QUIET_MS = 30 * 60 * 1000;
/* Kept by each running server, which is enough to stop one fault sending a flood. */
const told = new Map<string, number>();
export const forgetAlerts = (): void => told.clear();

const kindOf = (error: unknown): string => {
  const { name, cause, code } = (error ?? {}) as { name?: string; code?: string; cause?: { code?: string } };
  const detail = cause?.code ?? code;
  return `${name ?? typeof error}${detail ? ` (${detail})` : ''}`;
};

export async function alertError(where: string, error: unknown): Promise<void> {
  const to = process.env.ALERT_EMAIL;
  if (!to) return;
  const kind = kindOf(error);
  const key = `${where} ${kind}`;
  if (Date.now() - (told.get(key) ?? 0) < QUIET_MS) return;
  told.set(key, Date.now());
  try {
    await sendMail({ to, subject: `Inked Feather error: ${where}`, text: `Something failed on the shop's server.\n\nWhere: ${where}\nKind: ${kind}\nWhen: ${new Date().toISOString()}\n\nThe full details are in the server's log. You will not be told about this one again for 30 minutes.` });
  } catch (failed) {
    console.error('The error alert could not be sent:', failed);
  }
}
