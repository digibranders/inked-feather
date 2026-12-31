import type { NextRequest } from 'next/server';
import { sendWaitingNotices } from '@/lib/server/customer-notices';
import { alertError } from '@/lib/server/error-alerts';
import { ApiError } from '@/lib/server/errors';
import { json } from '@/lib/server/http';
import { handleGatewayEvent } from '@/lib/server/payments';

const MOST_BYTES = 200_000;

/* Called by the payment gateway, not by a browser, so there is no same-site check. The signature is what proves it. */
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body = await request.text();
    if (body.length > MOST_BYTES) return json({ error: { code: 'too_big' } }, 413);
    const result = await handleGatewayEvent(body, request.headers.get('x-webhook-signature') ?? '', request.headers.get('x-webhook-timestamp') ?? '');
    await sendWaitingNotices();
    return json(result);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: { code: error.code } }, error.status);
    console.error('A message from the payment gateway failed:', error);
    await alertError('Payment webhook', error);
    /* Anything but a success makes the gateway send it again later. */
    return json({ error: { code: 'unavailable' } }, 503);
  }
}
