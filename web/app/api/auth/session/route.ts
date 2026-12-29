import { z } from 'zod';
import { endSession, readContact, verifyCode } from '@/lib/server/customer-auth';
import { forgetCustomer, keepSession, tokenOf } from '@/lib/server/customer-request';
import { ApiError } from '@/lib/server/errors';
import { api, json, readBody } from '@/lib/server/http';

const Body = z.object({ contact: z.string().max(254), code: z.string().trim().regex(/^\d{6}$/) });

export const POST = api(async (request) => {
  const body = Body.safeParse(await readBody(request));
  if (!body.success) throw new ApiError('wrong_code', 'Enter the 6-digit code.', 422, undefined, { code: 'Enter the 6-digit code.' });
  const contact = readContact(body.data.contact);
  const session = await verifyCode(contact, body.data.code, tokenOf(request));
  const response = json({ [contact.kind]: contact.value });
  keepSession(request, response, session);
  return response;
});

export const DELETE = api(async (request) => {
  await endSession(tokenOf(request));
  const response = json({ signedIn: false });
  forgetCustomer(response);
  return response;
});
