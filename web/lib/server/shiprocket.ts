/* Shiprocket's API, and nothing about our own orders (courier.ts does that). It has no test mode: assigning a courier spends
   money from the wallet and a pickup sends a real person, so both happen only when staff ask. */
import { z } from 'zod';
import { ApiError } from './errors.ts';

const BASE = 'https://apiv2.shiprocket.in/v1/external';
const TIMEOUT_MS = 15_000;
/* The token lasts about ten days. A fresh one well before that costs nothing. */
const TOKEN_MS = 7 * 24 * 60 * 60 * 1000;

export interface Pickup { warehouseId: string; location: string; pincode: string }
export interface ShiprocketKeys { email: string; password: string; pickups: Pickup[] }

/* "del=Primary:131028;bom=Bhiwandi Store:421302" — for each warehouse, its pickup location's name in Shiprocket and pincode. */
const readPickups = (text: string): Pickup[] => text.split(';').flatMap((entry) => {
  const found = /^\s*([^=]+?)\s*=\s*(.+?)\s*:\s*([1-9]\d{5})\s*$/.exec(entry);
  return found?.[1] && found[2] && found[3] ? [{ warehouseId: found[1], location: found[2], pincode: found[3] }] : [];
});

export function shiprocketKeys(): ShiprocketKeys | null {
  const { SHIPROCKET_EMAIL: email, SHIPROCKET_PASSWORD: password, SHIPROCKET_PICKUPS = '' } = process.env;
  const pickups = readPickups(SHIPROCKET_PICKUPS);
  return email && password && pickups.length ? { email, password, pickups } : null;
}

/* Said to staff, so it carries Shiprocket's own words: "insufficient balance" is theirs to put right. */
export const courierRefused = (why: string): ApiError => new ApiError('courier_refused', `Shiprocket: ${why.slice(0, 200)}`, 409);

let held: { token: string; for: string; until: number } | null = null;
export const forgetToken = (): void => { held = null; };

async function send(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  } catch (error) {
    console.error(`Shiprocket did not answer ${path}:`, error);
    throw courierRefused('did not answer. Check the order in Shiprocket before trying again.');
  }
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function token(keys: ShiprocketKeys): Promise<string> {
  if (held && held.for === keys.email && held.until > Date.now()) return held.token;
  const { status, body } = await send('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: keys.email, password: keys.password }) });
  const read = z.object({ token: z.string().min(1) }).safeParse(body);
  if (!read.success) throw courierRefused(`would not sign in (${status}). Check the API user's email and password.`);
  held = { token: read.data.token, for: keys.email, until: Date.now() + TOKEN_MS };
  return held.token;
}

async function call(keys: ShiprocketKeys, method: 'GET' | 'POST', path: string, body?: unknown, again = true): Promise<unknown> {
  const answer = await send(path, {
    method, headers: { Authorization: `Bearer ${await token(keys)}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (answer.status === 401 && again) { forgetToken(); return call(keys, method, path, body, false); }
  if (answer.status >= 400) throw courierRefused((answer.body as { message?: string } | null)?.message ?? `refused with ${answer.status}`);
  return answer.body;
}

function read<T>(shape: z.ZodType<T>, body: unknown): T {
  const parsed = shape.safeParse(body);
  if (parsed.success) return parsed.data;
  console.error('Shiprocket sent an answer we did not expect:', JSON.stringify(body)?.slice(0, 500));
  throw courierRefused((body as { message?: string } | null)?.message ?? 'sent an answer we could not read.');
}

export async function createShipment(keys: ShiprocketKeys, order: Record<string, unknown>): Promise<{ srOrderId: number; shipmentId: number }> {
  const made = read(z.object({ order_id: z.coerce.number().int().positive(), shipment_id: z.coerce.number().int().positive() }), await call(keys, 'POST', '/orders/create/adhoc', order));
  return { srOrderId: made.order_id, shipmentId: made.shipment_id };
}

/* A refusal can arrive as a success with the reason inside, so the body is what is believed. */
export async function assignCourier(keys: ShiprocketKeys, shipmentId: number): Promise<{ awb: string; courier: string }> {
  const body = await call(keys, 'POST', '/courier/assign/awb', { shipment_id: shipmentId, is_return: 0 });
  const found = z.object({ awb_assign_status: z.literal(1), response: z.object({ data: z.object({ awb_code: z.string().min(4), courier_name: z.string().min(2) }) }) }).safeParse(body);
  if (found.success) return { awb: found.data.response.data.awb_code, courier: found.data.response.data.courier_name };
  const why = body as { message?: string; response?: { data?: { awb_assign_error?: string } } } | null;
  throw courierRefused(why?.response?.data?.awb_assign_error ?? why?.message ?? 'did not give a tracking number.');
}

export async function requestPickup(keys: ShiprocketKeys, shipmentId: number): Promise<void> {
  try {
    await call(keys, 'POST', '/courier/generate/pickup', { shipment_id: [shipmentId] });
  } catch (error) {
    if (!(error instanceof ApiError && /already in pickup queue/i.test(error.message))) throw error;
  }
}

export async function labelFor(keys: ShiprocketKeys, shipmentId: number): Promise<string> {
  const made = z.object({ label_url: z.url() }).safeParse(await call(keys, 'POST', '/courier/generate/label', { shipment_id: [shipmentId] }));
  return made.success ? made.data.label_url : '';
}

export const cancelShipment = async (keys: ShiprocketKeys, srOrderId: number): Promise<void> => { await call(keys, 'POST', '/orders/cancel', { ids: [srOrderId] }); };

/* The number Shiprocket gives a shipment's state, or 0 when there is nothing yet. */
export async function trackStatus(keys: ShiprocketKeys, awb: string): Promise<number> {
  const found = z.object({ tracking_data: z.object({ shipment_status: z.coerce.number().catch(0) }) }).safeParse(await call(keys, 'GET', `/courier/track/awb/${encodeURIComponent(awb)}`));
  return found.success ? found.data.tracking_data.shipment_status : 0;
}

/* False only when Shiprocket says no courier goes there. Any trouble finding out must not stop a sale. */
export async function courierGoesThere(keys: ShiprocketKeys, pincode: string, weightKg: number, cod: boolean): Promise<boolean> {
  try {
    const answers = await Promise.all([...new Set(keys.pickups.map((p) => p.pincode))].map(async (from) => {
      const query = new URLSearchParams({ pickup_postcode: from, delivery_postcode: pincode, weight: String(weightKg), cod: cod ? '1' : '0', declared_value: '500' });
      const answer = await send(`/courier/serviceability/?${query}`, { method: 'GET', headers: { Authorization: `Bearer ${await token(keys)}` } });
      return (answer.body as { status?: number } | null)?.status !== 404;
    }));
    return answers.some(Boolean);
  } catch (error) {
    console.error('Could not ask Shiprocket about a pincode:', error);
    return true;
  }
}
