import type { NextRequest } from 'next/server';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { alertError } from '@/lib/server/error-alerts';
import { syncCourier } from '@/lib/server/courier';
import { queueCartReminders } from '@/lib/server/customer-cart';
import { json } from '@/lib/server/http';
import { releaseExpired, remindUnpaid } from '@/lib/server/orders';
import { queueStockAlerts } from '@/lib/server/reader-signals';
import { askForReviews } from '@/lib/server/reviews';
import { hashToken, sameHash } from '@/lib/server/secrets';

/* For a scheduler, every few minutes: lets go of copies held by unpaid orders, tells
   people whose book is back, asks for reviews, and sends any email still waiting.
   Vercel Cron sends CRON_SECRET in this header by itself. */
export async function GET(request: NextRequest): Promise<Response> {
  const secret = process.env.CRON_SECRET ?? '';
  if (secret.length < 16 || !sameHash(hashToken(`Bearer ${secret}`), hashToken(request.headers.get('authorization') ?? ''))) return json({ error: { code: 'not_allowed' } }, 401);
  try {
    const released = await releaseExpired();
    await remindUnpaid();
    await queueStockAlerts();
    await syncCourier();
    await queueCartReminders();
    await askForReviews();
    return json({ released, ...(await sendWaitingNotices()) });
  } catch (error) {
    console.error('The orders job failed:', error);
    await alertError('Scheduled orders job', error);
    return json({ error: { code: 'unavailable' } }, 503);
  }
}
