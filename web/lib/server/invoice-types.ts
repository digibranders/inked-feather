/* What is printed on an invoice or a credit note. Money is in paise, tax rates in percent. */
export interface InvoiceLine {
  bookId: string; title: string; format: 'hardcover' | 'paperback' | 'ebook' | 'delivery';
  qty: number; unitPaise: number; discountPaise: number; hsn: string; rate: number;
  amountPaise: number; taxablePaise: number; taxPaise: number;
}
export interface InvoiceBody {
  /* "Tax invoice", "Bill of supply", "Invoice" or "Credit note". */
  title: string; number: string; issuedOn: string; saleId: string; soldOn: string;
  /* On a credit note: the invoice it corrects. */
  corrects?: string;
  seller: { name: string; address: string; gstin: string; state: string };
  buyer: { name: string; address: string[]; gstin: string };
  placeOfSupply: string; intraState: boolean; paidBy: string;
  lines: InvoiceLine[];
  taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number;
}
