import { NextResponse, type NextRequest } from 'next/server.js';
import { ZodError } from 'zod';
import { alertError } from './error-alerts.ts';
import { ApiError } from './errors.ts';
import { staffFromToken, type StaffMember, type StaffSignIn } from './staff-auth.ts';

export const STAFF_COOKIE = 'if_staff';
const PRIVATE = { 'Cache-Control': 'no-store' };

export const json = (body: unknown, status = 200): NextResponse => NextResponse.json(body, { status, headers: PRIVATE });

/* A browser names the site a request came from. Another site's page is refused. */
function assertSameSite(request: NextRequest): void {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (request.method !== 'GET' && (!origin || !URL.canParse(origin) || new URL(origin).host !== host)) {
    throw new ApiError('wrong_site', 'This request did not come from Inked Feather.', 403);
  }
}

/* Vercel sets this header itself and drops any value a visitor sends. */
export const addressOf = (request: NextRequest): string => (process.env.VERCEL ? request.headers.get('x-real-ip') : null) ?? 'local';

/* Postgres's own words for text it cannot store and for an id that is not one. */
const UNREADABLE = new Set(['22021', '22P02']);
const isUnreadable = (error: unknown): boolean => error instanceof ZodError || UNREADABLE.has((error as { cause?: { code?: string } } | null)?.cause?.code ?? '');

type Handler = (request: NextRequest) => Promise<Response>;

/* Wraps every API address: same-site check, known problems as clear messages, everything else logged and hidden. */
export const api = (handler: Handler): Handler => async (request) => {
  try {
    assertSameSite(request);
    return await handler(request);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: { code: error.code, message: error.message, retryIn: error.retryIn, fields: error.fields } }, error.status);
    if (isUnreadable(error)) return json({ error: { code: 'bad_request', message: 'The request could not be read.' } }, 400);
    console.error(`${request.method} ${request.nextUrl.pathname} failed:`, error);
    await alertError(`${request.method} ${request.nextUrl.pathname}`, error);
    return json({ error: { code: 'unavailable', message: 'Something went wrong on our side. Please try again in a moment.' } }, 503);
  }
};

/* Postgres cannot store the character numbered 0, and nobody types it, so it is left out. */
const withoutNulls = (_: string, value: unknown): unknown => (typeof value === 'string' ? value.replaceAll('\u0000', '') : value);

export async function readBody(request: NextRequest): Promise<unknown> {
  try {
    return JSON.parse(await request.text(), withoutNulls);
  } catch {
    throw new ApiError('bad_request', 'The request could not be read.', 400);
  }
}

export async function signedInStaff(request: NextRequest): Promise<StaffMember> {
  const person = await staffFromToken(request.cookies.get(STAFF_COOKIE)?.value);
  if (!person) throw new ApiError('auth_required', 'Sign in to continue.', 401);
  return person;
}

export function signInAnswer(request: NextRequest, { token, expiresAt, secondStep }: StaffSignIn): NextResponse {
  const response = json({ signedIn: !secondStep, secondStep });
  response.cookies.set(STAFF_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:', path: '/', expires: expiresAt });
  return response;
}

/* The body as bytes, stopping as soon as it passes the limit, so nobody can fill the server's memory. */
export async function readBytes(request: NextRequest, limit: number): Promise<Uint8Array> {
  const tooLarge = new ApiError('too_large', `That file is over ${Math.round(limit / 1_048_576)} MB.`, 413);
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw tooLarge;
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
    size += next.value.byteLength;
    if (size > limit) {
      await reader?.cancel();
      throw tooLarge;
    }
    parts.push(next.value);
  }
  return new Uint8Array(Buffer.concat(parts, size));
}

/* Vercel refuses an answer over 4.5 MB unless it is sent in parts. */
const PART = 256 * 1024;
export function streamed(bytes: Buffer): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(new Uint8Array(bytes.subarray(at, at + PART)));
      at += PART;
      if (at >= bytes.length) controller.close();
    },
  });
}

/* A private file to save. The browser is told never to guess at its kind or open it as a page. */
export const fileAnswer = ({ bytes, mime, filename }: { bytes: Buffer; mime: string; filename: string }): Response => new Response(streamed(bytes), {
  headers: {
    'Content-Type': mime, 'Content-Length': String(bytes.length), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  },
});
