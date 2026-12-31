import { z } from 'zod';
import { readCart, saveCart, setReminders } from '@/lib/server/customer-cart';
import { customerOf } from '@/lib/server/customer-request';
import { api, json, readBody } from '@/lib/server/http';

const Reminders = z.object({ reminders: z.boolean() });

export const GET = api(async (request) => json(await readCart((await customerOf(request)).userId)));
export const PUT = api(async (request) => {
  const { userId } = await customerOf(request);
  const body = await readBody(request);
  const reminders = Reminders.safeParse(body);
  return json(reminders.success ? await setReminders(userId, reminders.data.reminders) : await saveCart(userId, body));
});
