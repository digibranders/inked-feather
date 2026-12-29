/* Copies on the shelves. A copy can be sold when it is on hand and not set aside for another order.
   In stock_moves, the changes for one shelf always add up to the copies that can be sold. */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orderLines, stock, stockMoves } from '../../db/schema.ts';
import type { Tx } from './customer-auth.ts';

interface Copies { editionId: string; warehouseId: string; qty: number }

/* Every change to stock takes its rows through here, always in the same order, so two orders never wait for each other. */
export async function lockShelves(tx: Tx, editionIds: string[]): Promise<{ editionId: string; warehouseId: string; free: number }[]> {
  if (!editionIds.length) return [];
  const rows = await tx.select().from(stock).where(inArray(stock.editionId, [...new Set(editionIds)])).orderBy(asc(stock.editionId), asc(stock.warehouseId)).for('update');
  return rows.map((r) => ({ editionId: r.editionId, warehouseId: r.warehouseId, free: r.onHand - r.reserved }));
}

type Reason = 'reserved' | 'released' | 'sold' | 'returned';
/* What each step does to the copies on hand, to those set aside, and so to those that can be sold. */
const EFFECT: Record<Reason, { onHand: number; reserved: number }> = {
  reserved: { onHand: 0, reserved: 1 },
  released: { onHand: 0, reserved: -1 },
  sold: { onHand: -1, reserved: -1 },
  returned: { onHand: 1, reserved: 0 },
};

export async function moveCopies(tx: Tx, reason: Reason, orderId: string, copies: Copies[], staffId: string | null = null): Promise<void> {
  await lockShelves(tx, copies.map((c) => c.editionId));
  const { onHand, reserved } = EFFECT[reason];
  for (const { editionId, warehouseId, qty } of copies) {
    await tx.update(stock).set({ onHand: sql`${stock.onHand} + ${onHand * qty}`, reserved: sql`${stock.reserved} + ${reserved * qty}` })
      .where(and(eq(stock.editionId, editionId), eq(stock.warehouseId, warehouseId)));
    await tx.insert(stockMoves).values({ editionId, warehouseId, change: (onHand - reserved) * qty, reason, orderId, staffId });
  }
}

/* The printed copies in an order. */
export async function copiesOf(tx: Tx, orderId: string): Promise<Copies[]> {
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, orderId));
  return lines.flatMap(({ editionId, warehouseId, qty }) => (editionId && warehouseId ? [{ editionId, warehouseId, qty }] : []));
}
