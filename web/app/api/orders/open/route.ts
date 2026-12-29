import { NextResponse } from 'next/server';
import { keepLink } from '@/lib/server/customer-request';
import { api } from '@/lib/server/http';
import { openLink } from '@/lib/server/orders';

/* The link in an order email. The key goes into a cookie the page cannot read, and out of the address bar. */
export const GET = api(async (request) => {
  const { searchParams } = request.nextUrl;
  const orderId = searchParams.get('order') ?? '';
  const hash = await openLink(orderId, searchParams.get('key') ?? '');
  const response = new NextResponse(null, { status: 303, headers: { 'Location': hash ? `/order/${orderId}` : '/orders/find', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  if (hash) keepLink(request, response, hash);
  return response;
});
