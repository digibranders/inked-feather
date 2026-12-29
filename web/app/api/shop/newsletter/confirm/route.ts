import { NextResponse } from 'next/server';
import { confirmNewsletter } from '@/lib/server/customer-messages';
import { api } from '@/lib/server/http';

/* The link in the newsletter email. The shop's front page then says how it went. */
export const GET = api(async (request) => {
  const joined = await confirmNewsletter(request.nextUrl.searchParams.get('key') ?? '');
  return new NextResponse(null, { status: 303, headers: { 'Location': `/?news=${joined ? 'joined' : 'ended'}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
});
