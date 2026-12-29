/* Reading invoices and credit notes back, for the customer and for staff, and drawing them as a page to print or save. */
import { asc, eq } from 'drizzle-orm';
import { database } from '../../db/client.ts';
import { creditNotes, invoices } from '../../db/schema.ts';
import type { Visitor } from './customer-auth.ts';
import { ApiError } from './errors.ts';
import type { InvoiceBody } from './invoice-types.ts';
import { ownOrder } from './orders.ts';
import { can, type StaffMember } from './staff-auth.ts';

async function papersOf(orderId: string): Promise<InvoiceBody[]> {
  const db = database();
  const [bill] = await db.select({ body: invoices.body }).from(invoices).where(eq(invoices.orderId, orderId));
  if (!bill) throw new ApiError('no_invoice', 'The invoice is made when the order is packed. Please look again then.', 404);
  const notes = await db.select({ body: creditNotes.body }).from(creditNotes).where(eq(creditNotes.orderId, orderId)).orderBy(asc(creditNotes.number));
  return [bill.body, ...notes.map((n) => n.body)];
}

export async function customerInvoice(visitor: Visitor, orderId: string): Promise<InvoiceBody[]> {
  await ownOrder(database(), visitor, orderId);
  return papersOf(orderId);
}

/* What the staff screen asks for: the invoice, or the credit notes that correct it. */
export async function staffPapers(person: StaffMember, id: string, credit: boolean): Promise<InvoiceBody[]> {
  if (credit && !can(person, 'orders.refund')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  const papers = (await orderPapers(person, id)).filter((p) => Boolean(p.corrects) === credit);
  if (!papers.length) throw new ApiError('not_found', 'This order has no credit note.', 404);
  return papers;
}

/* "IF-10500" is a shop order and "T-201" a trade order. */
export async function orderPapers(person: StaffMember, id: string): Promise<InvoiceBody[]> {
  const trade = id.startsWith('T-');
  if (!can(person, trade ? 'trade' : 'orders.view') && !can(person, 'sales.view')) throw new ApiError('not_allowed', 'Your role cannot do that.', 403);
  if (!trade) return papersOf(id);
  const [bill] = await database().select({ body: invoices.body }).from(invoices).where(eq(invoices.tradeId, id));
  if (!bill) throw new ApiError('no_invoice', 'The invoice is made when the order is dispatched.', 404);
  return [bill.body];
}

/* ---- as a page ---- */
const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
const rs = (paise: number): string => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDay = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const FORMAT = { hardcover: 'Hardcover', paperback: 'Paperback', ebook: 'E-book', delivery: '' } as const;

/* The class names are the ones the admin's printed sheets already use. */
export function sheetHtml(d: InvoiceBody): string {
  const credit = Boolean(d.corrects);
  const tax: [string, number][] = d.intraState ? [['CGST', d.cgstPaise], ['SGST', d.sgstPaise]] : [['IGST', d.igstPaise]];
  const cell = (label: string, value: string, cls = 'r'): string => `<td class="${cls}" data-label="${label}">${value}</td>`;
  const rows = d.lines.map((l) => `<tr><td class="item">${esc(l.title)}${FORMAT[l.format] ? `<br><small>${FORMAT[l.format]}</small>` : ''}</td>${cell('HSN', esc(l.hsn), '')}${cell('Qty', String(l.qty))}${cell('Price', rs(l.unitPaise))}${cell('Discount', l.discountPaise ? rs(l.discountPaise) : '–')}${cell('Taxable', rs(l.taxablePaise))}${cell('GST', `${l.rate}%`)}${cell('Amount', rs(l.amountPaise))}</tr>`).join('');
  return `<article class="sheet">
    <header class="sheet-top"><div><h2>${esc(d.title)}</h2><p class="num">${esc(d.number)}<br>${longDay(d.issuedOn)}${d.corrects ? `<br>Corrects ${esc(d.corrects)}` : ''}<br>Order ${esc(d.saleId)}, placed ${longDay(d.soldOn)}</p></div>
      <div class="sheet-seller"><strong>${esc(d.seller.name)}</strong><br>${esc(d.seller.address || 'Registered office address to be added')}<br>${d.seller.gstin ? `GSTIN ${esc(d.seller.gstin)}` : 'GSTIN to be added'}</div></header>
    <div class="sheet-parties"><div><h3>${credit ? 'Credited to' : 'Billed to'}</h3><p>${[d.buyer.name, ...d.buyer.address].map(esc).join('<br>')}${d.buyer.gstin ? `<br>GSTIN ${esc(d.buyer.gstin)}` : ''}</p></div>
      <div><h3>Supply</h3><p>${d.seller.state ? `From ${esc(d.seller.state)}<br>` : ''}${d.placeOfSupply ? `Place of supply: ${esc(d.placeOfSupply)}<br>` : ''}${esc(d.paidBy)}</p></div></div>
    <table><thead><tr><th>Item</th><th>HSN</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Discount</th><th class="r">Taxable</th><th class="r">GST</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <dl class="sheet-sum num"><dt>Taxable value</dt><dd>${rs(d.taxablePaise)}</dd>${tax.map(([name, paise]) => `<dt>${name}${credit ? ' reversed' : ''}</dt><dd>${rs(paise)}</dd>`).join('')}<dt class="grand">${credit ? 'Total credited' : 'Total'}</dt><dd class="grand">${rs(d.totalPaise)}</dd></dl>
    ${d.lines.some((l) => l.rate > 0) ? '<p class="sheet-note">Prices include GST.</p>' : ''}</article>`;
}

const PAGE_STYLE = `
  :root { --ink: #162b52; --muted: #5b6478; --rule: #dcd7ca; --paper: #f7f3ea; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: #1d2433; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; max-width: 860px; margin: 0 auto; padding: 16px 20px 0; }
  .bar a { display: inline-flex; align-items: center; min-height: 44px; color: var(--ink); }
  .bar button { min-height: 44px; padding: 0 20px; border: 0; border-radius: 8px; background: var(--ink); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  .sheet { max-width: 820px; margin: 16px auto; padding: 40px; background: #fff; border: 1px solid var(--rule); border-radius: 8px; }
  h2 { margin: 0 0 6px; font-size: 24px; color: var(--ink); } h3 { margin: 0 0 4px; font-size: 13px; color: var(--muted); } p { margin: 0; }
  .sheet-top, .sheet-parties { display: flex; justify-content: space-between; gap: 32px; margin-bottom: 28px; } .sheet-seller { text-align: right; max-width: 320px; } .sheet-parties > div { flex: 1; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; } th { font-size: 13px; color: var(--muted); font-weight: 600; text-align: left; } th, td { padding: 10px 8px; border-bottom: 1px solid var(--rule); vertical-align: top; } th:first-child, td:first-child { padding-left: 0; } th:last-child, td:last-child { padding-right: 0; }
  .r { text-align: right; } td.r { white-space: nowrap; } small { color: var(--muted); }
  .sheet-sum { display: grid; grid-template-columns: auto auto; gap: 6px 32px; justify-content: end; margin: 20px 0 0; font-variant-numeric: tabular-nums; } .sheet-sum dd { margin: 0; text-align: right; } .grand { font-weight: 700; font-size: 17px; color: var(--ink); }
  .sheet-note { margin-top: 28px; font-size: 13px; color: var(--muted); }
  @media screen and (max-width: 640px) {
    .bar { padding: 12px 16px 0; } .sheet { margin: 12px 16px; padding: 20px 16px; } .sheet-top, .sheet-parties { flex-direction: column; gap: 16px; margin-bottom: 20px; } .sheet-seller { text-align: left; }
    thead { display: none; } tr { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 20px; padding: 12px 0; border-bottom: 1px solid var(--rule); } td, td.r { display: flex; justify-content: space-between; padding: 0; border: 0; } .item { display: block; grid-column: 1 / -1; font-weight: 600; } td[data-label]::before { content: attr(data-label); color: var(--muted); }
    .sheet-sum { justify-content: stretch; grid-template-columns: 1fr auto; }
  }
  @media print { @page { margin: 14mm; } body { background: none; } .bar { display: none; } .sheet { max-width: none; margin: 0; padding: 0; border: 0; break-after: page; } .sheet:last-child { break-after: auto; } tr { break-inside: avoid; } }`;

/* A page of its own. The browser's own print window also saves it as a PDF. */
export function papersPage(papers: InvoiceBody[]): string {
  const [first] = papers;
  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(first ? `${first.title} ${first.number.replaceAll('/', '-')}` : 'Invoice')}</title><style>${PAGE_STYLE}</style></head>
<body><div class="bar"><a href="/order/${encodeURIComponent(first?.saleId ?? '')}">Back to the order</a><button type="button" onclick="window.print()">Print or save as PDF</button></div>${papers.map(sheetHtml).join('')}</body></html>`;
}
