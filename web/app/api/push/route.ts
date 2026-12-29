import { keepSession, visitorOf, visitorWithSession } from '@/lib/server/customer-request';
import { ApiError } from '@/lib/server/errors';
import { api, json, readBody } from '@/lib/server/http';
import { DeviceInput, forgetDevice, keepDevice } from '@/lib/server/push';

/* Turns messages on for this browser. */
export const POST = api(async (request) => {
  const device = DeviceInput.safeParse(await readBody(request));
  if (!device.success) throw new ApiError('bad_device', 'This browser cannot get messages from us. We will still email you.', 422);
  const { visitor, opened } = await visitorWithSession(request);
  if (!visitor.sessionId) throw new Error('The session could not be opened');
  await keepDevice(visitor.sessionId, device.data);
  const response = json({ on: true });
  if (opened) keepSession(request, response, opened);
  return response;
});

export const DELETE = api(async (request) => {
  const { sessionId } = await visitorOf(request);
  if (sessionId) await forgetDevice(sessionId);
  return json({ on: false });
});
