import { visitorOf } from '@/lib/server/customer-request';
import { ApiError } from '@/lib/server/errors';
import { api } from '@/lib/server/http';
import { customerInvoice, papersPage } from '@/lib/server/invoices';

export const GET = api(async (request) => {
  const orderId = request.nextUrl.searchParams.get('order') ?? '';
  try {
    return new Response(papersPage(await customerInvoice(await visitorOf(request), orderId)), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    /* Someone who opened the link signed out is taken to the order page, which asks them to sign in. */
    if (error instanceof ApiError && request.headers.get('sec-fetch-mode') === 'navigate') return new Response(null, { status: 303, headers: { 'Location': `/order/${encodeURIComponent(orderId)}`, 'Cache-Control': 'no-store' } });
    throw error;
  }
});
