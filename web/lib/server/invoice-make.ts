/* Makes invoices and credit notes. Each is numbered and written in the same step as the sale or the return it is about, and is
   never changed afterwards. Prices include GST, so the tax is worked out from the price paid.
   The rates, and which of them apply, are to be confirmed by the publisher's accountant before launch. */
import { asc, eq, sql } from 'drizzle-orm';
import { creditNotes, documentCounters, invoices, orderLines, orders, settings, tradeLines, tradeOrders, warehouses } from '../../db/schema.ts';
import type { Tx } from './customer-auth.ts';
import type { InvoiceBody, InvoiceLine } from './invoice-types.ts';

type OrderRow = typeof orders.$inferSelect;
type LineRow = typeof orderLines.$inferSelect;

export const SELLER_NAME = 'Inked Feather Publication';
/* Percent, by HSN code: printed books, children's picture books, e-books. */
const TAX_RATES: Readonly<Record<string, number>> = { 4901: 0, 4903: 0, 998431: 5 };
const DELIVERY_ALONE = '996812';
const PAID_BY = { UPI: 'UPI', Card: 'Card', COD: 'Cash on delivery' } as const;
/* The first two digits of a GSTIN are its state. */
const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand',
  21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra and Nagar Haveli and Daman and Diu', 27: 'Maharashtra', 29: 'Karnataka', 30: 'Goa',
  31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman and Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh',
};

export const dayInIndia = (date: Date): string => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/* What was paid for a line, after its own part of the discount. */
export const paidForLine = (line: Pick<LineRow, 'unitPaise' | 'qty' | 'discountPaise'>): number => line.unitPaise * line.qty - line.discountPaise;

/* ---- numbers: IF/26-27/00001, starting again each April ---- */
function seriesOn(day: string, prefix: 'IF' | 'CN'): string {
  const [year = 0, month = 0] = day.split('-').map(Number);
  const start = month < 4 ? year - 1 : year;
  return `${prefix}/${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
/* The counter's row is held until the invoice is saved, so a step that fails gives its number back. */
async function nextNumber(tx: Tx, series: string): Promise<string> {
  const [row] = await tx.insert(documentCounters).values({ series, last: 1 }).onConflictDoUpdate({ target: documentCounters.series, set: { last: sql`${documentCounters.last} + 1` } }).returning();
  if (!row) throw new Error('No invoice number was given');
  return `${series}/${String(row.last).padStart(5, '0')}`;
}

/* ---- sums ---- */
type Sold = Pick<InvoiceLine, 'bookId' | 'title' | 'format' | 'qty' | 'unitPaise' | 'discountPaise' | 'hsn'>;
function taxed(line: Sold): InvoiceLine {
  const rate = TAX_RATES[line.hsn] ?? 0;
  const amountPaise = line.unitPaise * line.qty - line.discountPaise;
  const taxablePaise = Math.round((amountPaise * 100) / (100 + rate));
  return { ...line, rate, amountPaise, taxablePaise, taxPaise: amountPaise - taxablePaise };
}
/* Tax inside a state is half CGST and half SGST. Between states it is all IGST. */
export function splitTax(taxPaise: number, intraState: boolean): { cgst: number; sgst: number; igst: number } {
  const half = Math.round(taxPaise / 2);
  return intraState ? { cgst: half, sgst: taxPaise - half, igst: 0 } : { cgst: 0, sgst: 0, igst: taxPaise };
}
function totals(lines: InvoiceLine[], intraState: boolean): Pick<InvoiceBody, 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'totalPaise'> {
  const sum = (value: (line: InvoiceLine) => number): number => lines.reduce((total, line) => total + value(line), 0);
  const tax = lines.map((l) => splitTax(l.taxPaise, intraState));
  return {
    taxablePaise: sum((l) => l.taxablePaise), totalPaise: sum((l) => l.amountPaise),
    cgstPaise: tax.reduce((n, t) => n + t.cgst, 0), sgstPaise: tax.reduce((n, t) => n + t.sgst, 0), igstPaise: tax.reduce((n, t) => n + t.igst, 0),
  };
}

/* The state goods are sold from is the one in the GSTIN. Until there is one, the warehouse's. */
async function sellerFor(tx: Tx, warehouseId: string | null): Promise<InvoiceBody['seller']> {
  const [saved] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'business'));
  const { gstin = '', address = '' } = (saved?.value ?? {}) as { gstin?: string; address?: string };
  const places = await tx.select({ id: warehouses.id, state: warehouses.state }).from(warehouses).orderBy(asc(warehouses.sortOrder), asc(warehouses.id));
  const from = places.find((w) => w.id === warehouseId) ?? places[0];
  return { name: SELLER_NAME, address, gstin, state: GST_STATES[gstin.slice(0, 2)] ?? from?.state ?? '' };
}
/* Without a GSTIN nothing may be called a tax invoice. A sale with no tax on it is a bill of supply. */
const titleOf = (gstin: string, lines: InvoiceLine[]): string => (!gstin ? 'Invoice' : lines.some((l) => l.rate > 0) ? 'Tax invoice' : 'Bill of supply');

/* ---- a shop order ---- */
const linesOf = (tx: Tx, orderId: string): Promise<LineRow[]> => tx.select().from(orderLines).where(eq(orderLines.orderId, orderId)).orderBy(asc(orderLines.id));
const deliveryLine = (paise: number, lines: LineRow[]): Sold[] => (paise > 0
  /* Delivery is taxed as the books it brings. */
  ? [{ bookId: '', title: 'Delivery', format: 'delivery', qty: 1, unitPaise: paise, discountPaise: 0, hsn: lines.find((l) => l.format !== 'ebook')?.hsn ?? DELIVERY_ALONE }] : []);
function soldLines(lines: LineRow[]): Sold[] {
  return lines.map((l) => ({
    bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unitPaise: l.unitPaise, discountPaise: l.discountPaise, hsn: l.hsn ?? (l.format === 'ebook' ? '998431' : '4901'),
  }));
}

/* Once for each order, however often it is asked. The caller holds the order's row. */
export async function issueInvoice(tx: Tx, order: OrderRow): Promise<void> {
  const [already] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.orderId, order.id));
  if (already) return;
  const rows = await linesOf(tx, order.id);
  const seller = await sellerFor(tx, rows.find((l) => l.warehouseId)?.warehouseId ?? null);
  /* A download has no address, so it is counted as sold where the publisher is. */
  const placeOfSupply = order.address?.state ?? seller.state;
  const intraState = placeOfSupply === seller.state;
  const lines = [...soldLines(rows), ...deliveryLine(order.shippingPaise, rows)].map(taxed);
  const issuedOn = dayInIndia(new Date());
  const number = await nextNumber(tx, seriesOn(issuedOn, 'IF'));
  const a = order.address;
  const body: InvoiceBody = {
    title: titleOf(seller.gstin, lines), number, issuedOn, saleId: order.id, soldOn: dayInIndia(order.createdAt), seller,
    buyer: { name: order.name, address: a ? [a.line1, a.line2, a.landmark, `${a.city}, ${a.state} ${a.pincode}`].filter(Boolean) : [order.email], gstin: '' },
    placeOfSupply, intraState, paidBy: PAID_BY[order.method], lines, ...totals(lines, intraState),
  };
  await tx.insert(invoices).values({ number, orderId: order.id, body });
}

async function issueCredit(tx: Tx, orderId: string, returnId: string | null, keep: (invoice: InvoiceBody) => InvoiceLine[]): Promise<void> {
  const [bill] = await tx.select().from(invoices).where(eq(invoices.orderId, orderId));
  if (!bill) return;
  const lines = keep(bill.body);
  if (!lines.length) return;
  const issuedOn = dayInIndia(new Date());
  const number = await nextNumber(tx, seriesOn(issuedOn, 'CN'));
  const body: InvoiceBody = { ...bill.body, title: 'Credit note', number, issuedOn, corrects: bill.number, lines, ...totals(lines, bill.body.intraState) };
  await tx.insert(creditNotes).values({ number, invoiceNumber: bill.number, orderId, returnId, body });
}
/* A cancelled order, or a parcel that was never delivered. Nothing to do when it had no invoice. */
export const creditOrder = (tx: Tx, orderId: string): Promise<void> => issueCredit(tx, orderId, null, (bill) => bill.lines);
/* One book sent back, and the delivery charge when it was the last printed one. */
export const creditReturn = (tx: Tx, returnId: string, line: LineRow, withDelivery: boolean): Promise<void> => issueCredit(tx, line.orderId, returnId, (bill) => bill.lines.filter((l) => (l.format === 'delivery' ? withDelivery : l.bookId === line.bookId && l.format === line.format)));

/* ---- a trade order ---- */
export async function issueTradeInvoice(tx: Tx, trade: typeof tradeOrders.$inferSelect, rows: (typeof tradeLines.$inferSelect)[], warehouseId: string | null): Promise<void> {
  const seller = await sellerFor(tx, warehouseId);
  const intraState = trade.state === seller.state;
  const lines = rows.map((l) => taxed({ bookId: l.bookId, title: l.title, format: l.format, qty: l.qty, unitPaise: l.unitPaise, hsn: l.hsn, discountPaise: Math.round((l.unitPaise * l.qty * trade.discountPercent) / 100) }));
  const issuedOn = dayInIndia(new Date());
  const number = await nextNumber(tx, seriesOn(issuedOn, 'IF'));
  await tx.insert(invoices).values({
    number, tradeId: trade.id, body: {
      title: titleOf(seller.gstin, lines), number, issuedOn, saleId: trade.id, soldOn: dayInIndia(trade.createdAt), seller,
      buyer: { name: trade.shop, address: [trade.address, `${trade.city}, ${trade.state} ${trade.pincode}`], gstin: trade.gstin },
      placeOfSupply: trade.state, intraState, paidBy: 'Trade account', lines, ...totals(lines, intraState),
    },
  });
}
