import { after, type NextRequest } from 'next/server';
import { z } from 'zod';
import { courierNews } from '@/lib/server/courier';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { alertError } from '@/lib/server/error-alerts';
import { json } from '@/lib/server/http';
import { hashToken, sameHash } from '@/lib/server/secrets';

const News = z.object({ awb: z.coerce.string().max(60), shipment_status_id: z.coerce.number().int() });

/* Shiprocket calls this when a parcel moves. It does not sign its messages: it repeats a secret we gave it, in x-api-key.
   The address avoids the words "shiprocket" and "sr", which Shiprocket refuses in it. */
export async function POST(request: NextRequest): Promise<Response> {
  const secret = process.env.SHIPROCKET_WEBHOOK_TOKEN ?? '';
  if (secret.length < 16 || !sameHash(hashToken(secret), hashToken(request.headers.get('x-api-key') ?? ''))) return json({ error: { code: 'not_allowed' } }, 401);
  const news = News.safeParse(await request.json().catch(() => null));
  /* Anything else, such as the test message sent on saving the address, is simply accepted. */
  if (!news.success) return json({ received: true });
  try {
    await courierNews(news.data.awb, news.data.shipment_status_id);
    after(() => sendWaitingNotices());
    return json({ received: true });
  } catch (error) {
    console.error('News from the courier could not be used:', error);
    await alertError('Courier webhook', error);
    return json({ error: { code: 'unavailable' } }, 503);
  }
}
