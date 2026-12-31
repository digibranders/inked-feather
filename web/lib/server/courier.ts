/* Our orders and Shiprocket: staff book a courier for a packed order, and what the courier does moves the order on. An order
   that leaves from two warehouses is two shipments. */
import { and, asc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { courierBookings, orderLines, orders } from '../../db/schema.ts';
import { rupees } from './customer-pricing.ts';
import { ApiError } from './errors.ts';
import { moveOrder } from './orders.ts';
import { assignCourier, cancelShipment, courierGoesThere, createShipment, labelFor, requestPickup, shiprocketKeys, trackStatus, type ShiprocketKeys } from './shiprocket.ts';

/* A paperback in its packing. Set SHIPROCKET_COPY_KG once the books have been weighed. */
const copyKg = (): number => Number(process.env.SHIPROCKET_COPY_KG) || 0.35;
const weightOf = (copies: number): number => Math.round(copies * copyKg() * 100) / 100;

export const courierOn = (): boolean => shiprocketKeys() !== null;

export async function courierReaches(pincode: string, copies: number, cod: boolean): Promise<boolean> {
  const keys = shiprocketKeys();
  return keys ? courierGoesThere(keys, pincode, weightOf(copies), cod) : true;
}

type Booking = typeof courierBookings.$inferSelect;
const of = (orderId: string, warehouseId: string) => and(eq(courierBookings.orderId, orderId), eq(courierBookings.warehouseId, warehouseId));

/* Each step is saved as it is done, so pressing the button again carries on and never books or pays twice. */
export async function bookCourier(orderId: string): Promise<void> {
  const keys = shiprocketKeys();
  if (!keys) throw new ApiError('courier_off', 'Shiprocket is not set up.', 409);
  const db = database();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new ApiError('not_found', 'We could not find that order.', 404);
  if (order.status !== 'packed' || !order.address) throw new ApiError('wrong_step', 'A courier can be booked once the order is packed.', 409);
  const lines = await db.select().from(orderLines).where(eq(orderLines.orderId, orderId)).orderBy(asc(orderLines.id));
  const parcels = Map.groupBy(lines.filter((l) => l.warehouseId), (l) => l.warehouseId ?? '');
  const places = [...parcels.keys()].sort();
  const unknown = places.find((id) => !keys.pickups.some((p) => p.warehouseId === id));
  if (unknown) throw new ApiError('courier_off', `Add a Shiprocket pickup location for the warehouse "${unknown}" to SHIPROCKET_PICKUPS.`, 409);

  const [first = '', ...rest] = order.name.trim().split(/\s+/);
  for (const [index, warehouseId] of places.entries()) {
    const items = parcels.get(warehouseId) ?? [];
    const pickup = keys.pickups.find((p) => p.warehouseId === warehouseId);
    const copies = items.reduce((sum, l) => sum + l.qty, 0);
    const worth = items.reduce((sum, l) => sum + l.unitPaise * l.qty - l.discountPaise, 0);
    /* The delivery charge travels with the first parcel, so cash collected adds up to the order's total. */
    const collect = worth + (index === 0 ? order.shippingPaise : 0);
    let [booking] = await db.select().from(courierBookings).where(of(orderId, warehouseId));
    if (!booking || booking.cancelledAt) {
      const made = await createShipment(keys, {
        order_id: places.length > 1 ? `${orderId}-${warehouseId}` : orderId,
        order_date: order.createdAt.toISOString().slice(0, 10),
        pickup_location: pickup?.location,
        billing_customer_name: first, billing_last_name: rest.join(' '),
        billing_address: [order.address.line1, order.address.line2, order.address.landmark].filter(Boolean).join(', ').slice(0, 190),
        billing_city: order.address.city.slice(0, 30), billing_state: order.address.state, billing_country: 'India', billing_pincode: order.address.pincode,
        billing_phone: order.phone.replace(/\D/g, '').slice(-10), billing_email: order.email, shipping_is_billing: true,
        order_items: items.map((l) => ({ name: l.title.slice(0, 200), sku: `${l.bookId}-${l.format}`.slice(0, 50), units: l.qty, selling_price: rupees(Math.round((l.unitPaise * l.qty - l.discountPaise) / l.qty)), hsn: (l.hsn ?? '').replace(/\D/g, '') })),
        payment_method: order.method === 'COD' ? 'COD' : 'Prepaid',
        sub_total: rupees(collect),
        length: 23, breadth: 15, height: Math.min(100, 4 * copies), weight: weightOf(copies),
      });
      [booking] = await db.insert(courierBookings).values({ orderId, warehouseId, ...made })
        .onConflictDoUpdate({ target: [courierBookings.orderId, courierBookings.warehouseId], set: { ...made, awb: '', courier: '', labelUrl: '', state: 'booked', cancelledAt: null } }).returning();
    }
    if (!booking) throw new Error('The booking could not be saved');
    if (!booking.awb) {
      const assigned = await assignCourier(keys, booking.shipmentId);
      await db.update(courierBookings).set(assigned).where(of(orderId, warehouseId));
    }
    await requestPickup(keys, booking.shipmentId);
    if (!booking.labelUrl) await db.update(courierBookings).set({ labelUrl: await labelFor(keys, booking.shipmentId).catch(() => '') }).where(of(orderId, warehouseId));
  }
}

/* Shiprocket's shipment states: picked up, shipped, out for delivery, in transit; delivered; returned to us. */
const ON_ITS_WAY = [42, 6, 17, 18];
const DELIVERED = 7;
const RETURNED = 10;

/* The same news may arrive twice, late or out of order. A step already taken is left alone. */
const unlessDone = async (step: Promise<void>): Promise<void> => {
  try { await step; } catch (error) { if (!(error instanceof ApiError && error.code === 'wrong_step')) throw error; }
};

export async function courierNews(awb: string, status: number): Promise<void> {
  const state = status === DELIVERED ? 'delivered' as const : status === RETURNED ? 'returned' as const : ON_ITS_WAY.includes(status) ? 'moving' as const : null;
  if (!state) return;
  const db = database();
  const [booking] = await db.select().from(courierBookings).where(eq(courierBookings.awb, awb));
  if (!booking || booking.cancelledAt) return;
  /* News never takes a parcel backwards. */
  if (booking.state === 'delivered' || booking.state === 'returned') return;
  await db.update(courierBookings).set({ state }).where(of(booking.orderId, booking.warehouseId));

  const all = await db.select().from(courierBookings).where(and(eq(courierBookings.orderId, booking.orderId), isNull(courierBookings.cancelledAt)));
  const [order] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, booking.orderId));
  if (order?.status === 'packed' && all.every((b) => b.awb)) {
    await unlessDone(moveOrder(booking.orderId, 'shipped', all.map((b: Booking) => ({ warehouseId: b.warehouseId, courier: b.courier.slice(0, 60), tracking: b.awb, trackingUrl: `https://shiprocket.co/tracking/${encodeURIComponent(b.awb)}` }))));
  }
  if (all.every((b) => b.state === 'delivered')) await unlessDone(moveOrder(booking.orderId, 'delivered'));
  if (all.every((b) => b.state === 'returned')) await unlessDone(moveOrder(booking.orderId, 'rto'));
}

const MOST_CHECKS = 20;

/* For the scheduled job. Shiprocket sends news once and never again, so parcels still under way are asked about, and bookings
   for orders since cancelled are called off. One that fails is tried again next time. */
export async function syncCourier(): Promise<void> {
  const keys: ShiprocketKeys | null = shiprocketKeys();
  if (!keys) return;
  const db = database();
  const open = await db.select({ booking: courierBookings, order: orders.status }).from(courierBookings).innerJoin(orders, eq(orders.id, courierBookings.orderId))
    .where(and(isNull(courierBookings.cancelledAt), or(eq(orders.status, 'cancelled'), and(ne(courierBookings.awb, ''), sql`${courierBookings.state} in ('booked', 'moving')`))))
    .orderBy(asc(courierBookings.checkedAt)).limit(MOST_CHECKS);
  for (const { booking, order } of open) {
    try {
      await db.update(courierBookings).set({ checkedAt: new Date() }).where(of(booking.orderId, booking.warehouseId));
      if (order === 'cancelled') {
        await cancelShipment(keys, booking.srOrderId);
        await db.update(courierBookings).set({ cancelledAt: new Date() }).where(of(booking.orderId, booking.warehouseId));
      } else {
        await courierNews(booking.awb, await trackStatus(keys, booking.awb));
      }
    } catch (error) {
      console.error(`Could not bring order ${booking.orderId} up to date with Shiprocket:`, error);
    }
  }
}
