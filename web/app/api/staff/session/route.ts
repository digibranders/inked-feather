import { z } from 'zod';
import { ApiError } from '@/lib/server/errors';
import { STAFF_COOKIE, api, json, readBody } from '@/lib/server/http';
import { endStaffSession, staffFromToken, verifyStaffCode } from '@/lib/server/staff-auth';

const Body = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), code: z.string().trim().regex(/^\d{6}$/) });

export const GET = api(async (request) => {
  const person = await staffFromToken(request.cookies.get(STAFF_COOKIE)?.value);
  if (!person) throw new ApiError('auth_required', 'Sign in to continue.', 401);
  return json({ name: person.name, email: person.email, role: person.role, roleLabel: person.roleLabel });
});

export const POST = api(async (request) => {
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('bad_code', 'Enter the 6-digit code from the email.', 422);
  const { token, expiresAt, secondStep } = await verifyStaffCode(body.data.email, body.data.code);
  const response = json({ signedIn: !secondStep, secondStep });
  response.cookies.set(STAFF_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:', path: '/', expires: expiresAt });
  return response;
});

export const DELETE = api(async (request) => {
  await endStaffSession(request.cookies.get(STAFF_COOKIE)?.value);
  const response = json({ signedIn: false });
  response.cookies.delete(STAFF_COOKIE);
  return response;
});
