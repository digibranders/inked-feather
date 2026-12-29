import { renderSVG } from 'uqr';
import { z } from 'zod';
import { ApiError } from '@/lib/server/errors';
import { STAFF_COOKIE, api, json, readBody } from '@/lib/server/http';
import { passSecondStep, secondStepFor } from '@/lib/server/staff-auth';

const Body = z.object({ code: z.string().transform((v) => v.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/)) });

export const GET = api(async (request) => {
  const step = await secondStepFor(request.cookies.get(STAFF_COOKIE)?.value);
  if (!step) throw new ApiError('start_again', 'Sign in again from the start.', 401);
  return json({ setup: step.setup && { key: step.setup.key, picture: renderSVG(step.setup.link) } });
});

export const POST = api(async (request) => {
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('bad_code', 'Enter the 6-digit code from your authenticator app.', 422);
  await passSecondStep(request.cookies.get(STAFF_COOKIE)?.value, body.data.code);
  return json({ signedIn: true });
});
