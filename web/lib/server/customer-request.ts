/* The two cookies a customer's browser carries: their session, and the orders they opened from a secret link. */
import type { NextRequest, NextResponse } from 'next/server';
import { openSession, visitorFromToken, type Session, type Visitor } from './customer-auth.ts';
import { ApiError } from './errors.ts';

export const CUSTOMER_COOKIE = 'if_customer';
export const LINKS_COOKIE = 'if_order_links';
const MOST_LINKS = 5;
const LINK_DAYS = 30;

const options = (request: NextRequest) => ({ httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:', path: '/' }) as const;

export const tokenOf = (request: NextRequest): string | undefined => request.cookies.get(CUSTOMER_COOKIE)?.value;
const linksOf = (request: NextRequest): string[] => (request.cookies.get(LINKS_COOKIE)?.value ?? '').split('.').filter((hash) => /^[0-9a-f]{64}$/.test(hash)).slice(0, MOST_LINKS);

export const visitorOf = (request: NextRequest): Promise<Visitor> => visitorFromToken(tokenOf(request), linksOf(request));

/* Only for pages that belong to an account. */
export async function customerOf(request: NextRequest): Promise<Visitor & { userId: string }> {
  const visitor = await visitorOf(request);
  if (!visitor.userId) throw new ApiError('auth_required', 'Please sign in to continue.', 401);
  return { ...visitor, userId: visitor.userId };
}

/* A session is made when a visitor first needs one, not for everyone who looks at a page. */
export async function visitorWithSession(request: NextRequest): Promise<{ visitor: Visitor; opened: Session | null }> {
  const visitor = await visitorOf(request);
  if (visitor.sessionId) return { visitor, opened: null };
  const opened = await openSession();
  return { visitor: { ...visitor, sessionId: opened.id }, opened };
}

export const keepSession = (request: NextRequest, response: NextResponse, session: { token: string; expiresAt: Date }): void => {
  response.cookies.set(CUSTOMER_COOKIE, session.token, { ...options(request), expires: session.expiresAt });
};
export function keepLink(request: NextRequest, response: NextResponse, hash: string): void {
  const links = [hash, ...linksOf(request).filter((h) => h !== hash)].slice(0, MOST_LINKS);
  response.cookies.set(LINKS_COOKIE, links.join('.'), { ...options(request), maxAge: LINK_DAYS * 86_400 });
}
export function forgetCustomer(response: NextResponse): void {
  response.cookies.delete(CUSTOMER_COOKIE);
  response.cookies.delete(LINKS_COOKIE);
}
