import { renewSession } from '@/lib/server/customer-auth';
import { deleteAccount, listFavourites } from '@/lib/server/customer-profile';
import { forgetCustomer, keepSession, tokenOf, visitorOf } from '@/lib/server/customer-request';
import { smsReady } from '@/lib/server/customer-sms';
import { api, json } from '@/lib/server/http';
import { hasDevice } from '@/lib/server/push';
import { pushPublicKey } from '@/lib/server/push-crypto';
import { gateway } from '@/lib/server/payments';

/* Asked once when the shop opens: who is here, and which ways to sign in and pay are switched on. */
export const GET = api(async (request) => {
  const visitor = await visitorOf(request);
  const response = json({
    email: visitor.email, phone: visitor.phone, name: visitor.name,
    favourites: visitor.userId ? await listFavourites(visitor.userId) : null,
    sms: smsReady(), gateway: gateway()?.name ?? null,
    push: { key: pushPublicKey(), on: visitor.sessionId ? await hasDevice(visitor.sessionId) : false },
  });
  const token = tokenOf(request);
  const expiresAt = token && visitor.sessionId ? await renewSession(token) : null;
  if (token && expiresAt) keepSession(request, response, { token, expiresAt });
  return response;
});

export const DELETE = api(async (request) => {
  await deleteAccount(await visitorOf(request));
  const response = json({ deleted: true });
  forgetCustomer(response);
  return response;
});
