import { z } from 'zod';
import { readContact, requestCode } from '@/lib/server/customer-auth';
import { addressOf, api, json, readBody } from '@/lib/server/http';

const Body = z.object({ contact: z.string().max(254).catch('') }).catch({ contact: '' });

export const POST = api(async (request) => json(await requestCode(readContact(Body.parse(await readBody(request)).contact), addressOf(request))));
