/* Cashfree, the payment company. The customer pays in Cashfree's own window, so card and UPI details never reach us. Whether an
   order is paid is always asked from Cashfree itself, or read from a message it has signed. */
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { siteUrl } from './customer-notices.ts';
import { ApiError } from './errors.ts';
import type { Gateway, GatewayEvent } from './payments.ts';
import { rupees } from './customer-pricing.ts';
import { sameHash } from './secrets.ts';

export type CashfreeMode = 'sandbox' | 'production';
export interface CashfreeKeys { appId: string; secretKey: string; mode: CashfreeMode }

const HOSTS: Record<CashfreeMode, string> = { sandbox: 'https://sandbox.cashfree.com/pg', production: 'https://api.cashfree.com/pg' };
const API_VERSION = '2026-01-01';
const TIMEOUT_MS = 10_000;
/* Cashfree refuses an order that would expire almost at once. */
const SHORTEST_EXPIRY_MS = 16 * 60 * 1000;
/* Money on its way counts as sent. Anything else stays open for staff to see. */
const REFUND_ACCEPTED = ['SUCCESS', 'PENDING'];

export function cashfreeKeys(): CashfreeKeys | null {
  const { CASHFREE_APP_ID: appId, CASHFREE_SECRET_KEY: secretKey, CASHFREE_ENV } = process.env;
  return appId && secretKey ? { appId, secretKey, mode: CASHFREE_ENV === 'production' ? 'production' : 'sandbox' } : null;
}

const unavailable = (): ApiError => new ApiError('payments_unavailable', 'We could not reach the payment company. Please try again in a moment.', 503);

const Order = z.object({ order_amount: z.coerce.number(), payment_session_id: z.string().min(1) });
const Attempts = z.array(z.object({ cf_payment_id: z.coerce.string(), payment_status: z.string(), payment_amount: z.coerce.number() }));
const Refund = z.object({ cf_refund_id: z.coerce.string(), refund_status: z.string() });
const Message = z.object({
  type: z.string(),
  data: z.object({
    order: z.object({ order_id: z.string() }),
    payment: z.object({ cf_payment_id: z.coerce.string(), payment_amount: z.coerce.number(), payment_message: z.string().nullish() }),
  }),
});
const EVENT_TYPES: Record<string, GatewayEvent['type']> = { PAYMENT_SUCCESS_WEBHOOK: 'payment.captured', PAYMENT_FAILED_WEBHOOK: 'payment.failed' };

/* An answer we cannot read is not the customer's mistake. */
function expect<T>(shape: z.ZodType<T>, answer: unknown): T {
  const parsed = shape.safeParse(answer);
  if (parsed.success) return parsed.data;
  console.error('Cashfree sent an answer we did not expect:', parsed.error.message);
  throw unavailable();
}

const paise = (amount: number): number => Math.round(amount * 100);
const at = (orderId: string): string => `/orders/${encodeURIComponent(orderId)}`;

export function cashfreeGateway({ appId, secretKey, mode }: CashfreeKeys): Gateway {
  /* "exists" is returned when Cashfree already has what we are asking it to make, so the caller can read it instead. */
  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ exists: boolean; data: unknown }> {
    let response: Response;
    try {
      response = await fetch(`${HOSTS[mode]}${path}`, {
        method, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store',
        headers: { 'x-client-id': appId, 'x-client-secret': secretKey, 'x-api-version': API_VERSION, 'Content-Type': 'application/json', Accept: 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      console.error(`Cashfree did not answer ${method} ${path}:`, error);
      throw unavailable();
    }
    if (response.status === 409) return { exists: true, data: null };
    if (!response.ok) {
      console.error(`Cashfree refused ${method} ${path} with ${response.status}: ${(await response.text()).slice(0, 500)}`);
      throw unavailable();
    }
    return { exists: false, data: await response.json() };
  }
  const readOrder = async (orderId: string) => expect(Order, (await call('GET', at(orderId))).data);

  return {
    name: 'cashfree',
    mode,
    createOrder: async ({ orderId, amountPaise, method, buyer, expiresAt }) => {
      const site = siteUrl();
      /* Cashfree takes only public https addresses, which a computer under development does not have. */
      const online = site.startsWith('https://');
      const made = await call('POST', '/orders', {
        order_id: orderId,
        order_amount: rupees(amountPaise),
        order_currency: 'INR',
        order_expiry_time: new Date(Math.max(expiresAt?.getTime() ?? 0, Date.now() + SHORTEST_EXPIRY_MS)).toISOString(),
        customer_details: { customer_id: `c${orderId.replace(/[^A-Za-z0-9]/g, '')}`, customer_name: buyer.name, customer_email: buyer.email, customer_phone: buyer.phone.replace(/\D/g, '').slice(-10) },
        order_meta: {
          payment_methods: method === 'UPI' ? 'upi' : 'cc,dc',
          ...(online ? { return_url: `${site}/order/${encodeURIComponent(orderId)}`, notify_url: `${site}/api/payments/webhook` } : {}),
        },
      });
      const order = made.exists ? await readOrder(orderId) : expect(Order, made.data);
      if (paise(order.order_amount) !== amountPaise) {
        console.error(`Cashfree already has order ${orderId} for a different amount`);
        throw unavailable();
      }
      return { gatewayOrderId: orderId, sessionId: order.payment_session_id };
    },
    resume: async (gatewayOrderId) => ({ sessionId: (await readOrder(gatewayOrderId)).payment_session_id }),
    confirm: async ({ gatewayOrderId, amountPaise }) => {
      const attempts = expect(Attempts, (await call('GET', `${at(gatewayOrderId)}/payments`)).data);
      const paid = attempts.find((a) => a.payment_status === 'SUCCESS' && paise(a.payment_amount) === amountPaise);
      if (paid) return { status: 'paid', gatewayPaymentId: paid.cf_payment_id };
      return { status: attempts.some((a) => a.payment_status === 'PENDING') ? 'pending' : 'unpaid' };
    },
    readEvent: (body, signature, timestamp) => {
      if (!sameHash(createHmac('sha256', secretKey).update(timestamp + body).digest('base64'), signature)) return null;
      const message = Message.safeParse(JSON.parse(body));
      if (!message.success) return { id: `cf_other_${signature}`, type: 'other', name: 'other', gatewayOrderId: '', gatewayPaymentId: '', amountPaise: 0, failure: '' };
      const { type, data: { order, payment } } = message.data;
      return {
        id: `cf_${type}_${payment.cf_payment_id}`, type: EVENT_TYPES[type] ?? 'other', name: type, gatewayOrderId: order.order_id,
        gatewayPaymentId: payment.cf_payment_id, amountPaise: paise(payment.payment_amount), failure: payment.payment_message ?? '',
      };
    },
    refund: async ({ gatewayOrderId, amountPaise, key }) => {
      /* Cashfree takes letters and numbers only. The same id twice makes one refund. */
      const refundId = key.replaceAll('-', '');
      const made = await call('POST', `${at(gatewayOrderId)}/refunds`, { refund_id: refundId, refund_amount: rupees(amountPaise), refund_note: 'Inked Feather refund' });
      const refund = expect(Refund, made.exists ? (await call('GET', `${at(gatewayOrderId)}/refunds/${refundId}`)).data : made.data);
      if (!REFUND_ACCEPTED.includes(refund.refund_status)) throw new ApiError('refund_refused', `Cashfree has not accepted this refund (${refund.refund_status}). Check it in the Cashfree dashboard.`, 409);
      return { gatewayRefundId: refund.cf_refund_id };
    },
  };
}
