/* Emails to the shop's own people, so nobody has to keep the admin open to learn of an order. They go to the addresses in
   Settings, or to the owners until those are filled in. They say what to do and link to it, but never where a customer lives
   or how to reach them, because an inbox is shared and forwarded far more easily than the admin. */
import { and, eq } from 'drizzle-orm';
import { notices, orderLines, orders, settings, staff } from '../../db/schema.ts';
import type { Tx } from './customer-auth.ts';
import { siteUrl } from './customer-notices.ts';
import { money } from './customer-pricing.ts';

type Alert = 'staff_new_order' | 'staff_cancelled' | 'staff_return' | 'staff_message' | 'staff_manuscript';
const FORMAT = { hardcover: 'Hardcover', paperback: 'Paperback', ebook: 'E-book' } as const;

async function shopInbox(tx: Tx): Promise<string[]> {
  const [saved] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'business'));
  const chosen = (saved?.value as { alerts?: string[] } | undefined)?.alerts ?? [];
  if (chosen.length) return chosen;
  return (await tx.select({ email: staff.email }).from(staff).where(and(eq(staff.role, 'owner'), eq(staff.active, true)))).map((p) => p.email);
}

/* Written down in the same step as the change it is about, and sent with the customer's own email. */
export async function alertShop(tx: Tx, template: Alert, { subject, lines, page, orderId = null }: { subject: string; lines: string[]; page: string; orderId?: string | null }): Promise<void> {
  const inbox = await shopInbox(tx);
  if (!inbox.length) return;
  const body = [...lines, `Open it in the admin:\n${siteUrl()}/admin#/${page}`].filter(Boolean).join('\n\n');
  await tx.insert(notices).values(inbox.map((recipient) => ({ channel: 'email' as const, recipient, template, orderId, subject, body })));
}

export async function alertAboutOrder(tx: Tx, orderId: string, template: 'staff_new_order' | 'staff_cancelled' | 'staff_return', note = ''): Promise<void> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error(`Order ${orderId} is gone`);
  const books = await tx.select().from(orderLines).where(eq(orderLines.orderId, orderId));
  const subject = {
    staff_new_order: `New order ${orderId}, ${money(order.totalPaise)}`,
    staff_cancelled: `Order ${orderId} was cancelled by the customer`,
    staff_return: `Return requested on order ${orderId}`,
  }[template];
  const next = {
    staff_new_order: order.address ? `Going to ${order.address.city}. Pack it and hand it to the courier.` : 'Only e-books, so there is nothing to pack.',
    staff_cancelled: order.method === 'COD' ? 'Do not send it. Nothing was paid.' : 'Do not send it. A refund is due.',
    staff_return: 'Approve it or reply with a reason.',
  }[template];
  await alertShop(tx, template, {
    subject, orderId, page: `orders?open=${orderId}`,
    lines: [books.map((l) => `${l.title} (${FORMAT[l.format]}) x ${l.qty}`).join('\n'), `Total: ${money(order.totalPaise)} (${order.method === 'COD' ? 'cash on delivery' : 'paid online'})`, note, next],
  });
}
