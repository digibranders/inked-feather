/* Text messages. No SMS service is set up yet (it needs DLT registration), so on this computer they go to the same test
   inbox as emails, and on a live server they are refused. A real service replaces the body of sendSms and smsReady. */
import { localMail, sendMail } from './mail.ts';

export const smsReady = (): boolean => localMail();

export async function sendSms({ phone, text }: { phone: string; text: string }): Promise<void> {
  if (!smsReady()) throw new Error('No SMS service is set up');
  await sendMail({ to: `+91 ${phone}`, subject: text, text: 'Sent as a text message.' });
}
