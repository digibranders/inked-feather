/* Rules for the publishing side of the business: royalties, customers, reports, printing, trade and submissions.
   Sample records only. Rates, taxes and terms are assumptions to be replaced by the real contracts. */
(function (root) {
  'use strict';

  const PRINT = ['hardcover', 'paperback'];
  const FORMATS = [...PRINT, 'ebook'];
  const DEFAULT_RATES = { hardcover: 10, paperback: 7.5, ebook: 25 };
  const DEFAULT_SETTINGS = { shippingFee: 49, freeFrom: 499, tds: 10, gstin: '', address: '' };
  const TRADE_FLOW = ['enquiry', 'quoted', 'confirmed', 'dispatched', 'paid'];
  const TRADE_MINIMUM = 10;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const UNSOLD = ['cancelled', 'refunded', 'pending_payment', 'rto', 'return_received'];

  const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);
  const rupees = (value) => `₹${value.toLocaleString('en-IN')}`;
  const reference = (value) => {
    const ref = String(value || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(ref)) throw new RangeError('Enter the bank reference: 6 to 30 letters and digits');
    return ref;
  };

  /* ---- royalties ---- */
  function contractErrors({ rates, advance }) {
    const errors = [];
    if (FORMATS.some((f) => !(rates[f] >= 0 && rates[f] <= 60))) errors.push('Each royalty rate is a percentage from 0 to 60');
    if (!Number.isInteger(advance) || advance < 0) errors.push('The advance is a whole number of rupees, or 0');
    return errors;
  }

  /* Royalty is earned on delivered copies, at a percentage of the price paid for each. */
  function statement(contract, books, orders, tdsRate) {
    const own = new Map(books.filter((b) => b.author === contract.author).map((b) => [b.id, b]));
    const totals = new Map();
    orders.filter((o) => o.status === 'delivered').forEach((o) => o.lines.filter((l) => own.has(l.bookId)).forEach((l) => {
      const key = `${l.bookId}|${l.format}`;
      const row = totals.get(key) || { bookId: l.bookId, title: own.get(l.bookId).title, format: l.format, copies: 0, value: 0 };
      row.copies += l.qty;
      row.value += l.unit * l.qty;
      totals.set(key, row);
    }));
    const rows = [...totals.values()]
      .map((r) => ({ ...r, rate: contract.rates[r.format], royalty: Math.round((r.value * contract.rates[r.format]) / 100) }))
      .sort((a, b) => a.title.localeCompare(b.title) || FORMATS.indexOf(a.format) - FORMATS.indexOf(b.format));
    const earned = sum(rows, (r) => r.royalty);
    const recouped = Math.min(earned, contract.advance);
    const paid = sum(contract.payouts, (p) => p.gross);
    const gross = Math.max(0, earned - recouped - paid);
    const tds = Math.round((gross * tdsRate) / 100);
    return { rows, earned, recouped, unearned: contract.advance - recouped, paid, gross, tds, payable: gross - tds };
  }

  function pay(contract, { amount, reference: ref, date }, current) {
    const clean = reference(ref);
    if (!current.payable) throw new RangeError('Nothing is owed on this statement');
    if (amount !== current.payable) throw new RangeError(`The amount to pay is ${rupees(current.payable)}`);
    contract.payouts.push({ gross: current.gross, tds: current.tds, net: current.payable, reference: clean, date });
    return contract;
  }

  /* ---- customers and reports ---- */
  function customers(orders) {
    const people = new Map();
    orders.forEach((o) => {
      const key = `${o.customer}|${o.pincode}`;
      const person = people.get(key) || { key, name: o.customer, city: o.city, pincode: o.pincode, orders: 0, spent: 0, returns: 0, last: o.placed };
      person.orders += 1;
      if (!UNSOLD.includes(o.status)) person.spent += o.total;
      if (o.status.startsWith('return') || o.status === 'refunded') person.returns += 1;
      if (o.placed > person.last) person.last = o.placed;
      people.set(key, person);
    });
    return [...people.values()].sort((a, b) => b.spent - a.spent);
  }

  function salesReport(books, orders, { since, by }) {
    const byId = new Map(books.map((b) => [b.id, b]));
    const rows = new Map();
    orders.filter((o) => !UNSOLD.includes(o.status) && new Date(o.placed) >= since).forEach((o) => o.lines.forEach((l) => {
      const book = byId.get(l.bookId);
      if (!book) return;
      const name = by === 'book' ? book.title : by === 'author' ? book.author : by === 'warehouse' ? (o.warehouse || 'download') : l.format;
      const row = rows.get(name) || { name, copies: 0, revenue: 0 };
      row.copies += l.qty;
      row.revenue += l.unit * l.qty;
      rows.set(name, row);
    }));
    return [...rows.values()].sort((a, b) => b.revenue - a.revenue);
  }

  /* ---- print runs ---- */
  function newPrintRun({ bookId, format, qty, printer = '', unitCost = 0, due = '' }) {
    if (!bookId) throw new RangeError('Choose a book');
    if (!PRINT.includes(format)) throw new RangeError('Only printed editions are printed');
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000) throw new RangeError('Say how many copies, from 1 to 100,000');
    if (!String(printer).trim()) throw new RangeError('Name the printer');
    if (!(unitCost >= 0)) throw new RangeError('Cost per copy cannot be negative');
    if (!due) throw new RangeError('Give the date the copies are due');
    return { bookId, format, qty, printer: String(printer).trim(), unitCost, due, status: 'ordered' };
  }

  function receivePrintRun(books, run, split) {
    if (run.status !== 'ordered') throw new RangeError('These copies have already been received');
    if (split.some((n) => !Number.isInteger(n) || n < 0) || sum(split, (n) => n) !== run.qty) throw new RangeError(`Split all ${run.qty} copies across the warehouses`);
    const book = books.find((b) => b.id === run.bookId);
    if (!book) throw new RangeError('That book no longer exists');
    if (!book.stock[run.format]) book.stock[run.format] = split.map(() => 0);
    split.forEach((n, i) => { book.stock[run.format][i] += n; });
    run.status = 'received';
    run.split = [...split];
    return run;
  }

  /* ---- trade ---- */
  function newTrade({ shop, city, email, discount, lines }, books) {
    if (!String(shop || '').trim()) throw new RangeError('Name the shop or library');
    if (!String(city || '').trim()) throw new RangeError('Say which city');
    if (!EMAIL.test(String(email || ''))) throw new RangeError('Enter a valid email address');
    if (!(discount >= 0 && discount <= 55)) throw new RangeError('The trade discount is from 0 to 55 percent');
    const clean = lines.filter((l) => l.qty > 0);
    if (!clean.length || clean.some((l) => !books.find((b) => b.id === l.bookId)?.prices[l.format])) throw new RangeError('Choose a book and an edition it is sold in');
    if (clean.some((l) => !Number.isInteger(l.qty)) || sum(clean, (l) => l.qty) < TRADE_MINIMUM) throw new RangeError(`Trade orders start at ${TRADE_MINIMUM} copies`);
    return { shop: shop.trim(), city: city.trim(), email: email.trim(), discount, lines: clean, status: 'enquiry' };
  }

  const tradeTotal = (trade, books) => Math.round(sum(trade.lines, (l) => books.find((b) => b.id === l.bookId).prices[l.format] * l.qty) * (1 - trade.discount / 100));
  const nextTrade = (status) => TRADE_FLOW[TRADE_FLOW.indexOf(status) + 1] || null;

  function advanceTrade(trade) {
    const next = nextTrade(trade.status);
    if (!next) throw new RangeError('This order is already finished');
    trade.status = next;
    return trade;
  }

  /* ---- manuscripts ---- */
  function decide(script, status, note = '') {
    if (['offer', 'declined'].includes(script.status)) throw new RangeError('This submission is already closed');
    if (!['reading', 'offer', 'declined'].includes(status)) throw new RangeError('Choose what happens next');
    if (status === 'declined' && !String(note).trim()) throw new RangeError('Write a short note to the writer');
    script.status = status;
    if (String(note).trim()) script.note = String(note).trim();
    return script;
  }

  /* ---- settings ---- */
  function settingsErrors({ shippingFee, freeFrom, tds, gstin }) {
    const errors = [];
    if (!Number.isInteger(shippingFee) || shippingFee < 0) errors.push('Delivery fee is a whole number of rupees, or 0');
    if (!Number.isInteger(freeFrom) || freeFrom < 0) errors.push('Free delivery threshold is a whole number of rupees');
    if (!(tds >= 0 && tds <= 30)) errors.push('Tax deducted is from 0 to 30 percent');
    if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) errors.push('That GSTIN does not have the 15-character format');
    return errors;
  }

  /* ---- sample records ---- */
  function createBusiness(D, orders) {
    const advances = [1500, 0, 2500, 0, 800, 0, 0, 1200];
    const contracts = D.AUTHORS.map((a, i) => ({ author: a.name, rates: { ...DEFAULT_RATES }, advance: advances[i % advances.length], payouts: [] }));
    const id = (i) => D.BOOKS[i % D.BOOKS.length].id;
    const printRuns = [
      { id: 'P-101', bookId: id(4), format: 'paperback', qty: 500, printer: 'Sagar Offset, Delhi', unitCost: 62, due: '2026-12-18', status: 'ordered' },
      { id: 'P-102', bookId: id(6), format: 'paperback', qty: 300, printer: 'Sagar Offset, Delhi', unitCost: 58, due: '2026-12-22', status: 'ordered' },
      { id: 'P-100', bookId: id(0), format: 'hardcover', qty: 250, printer: 'Coromandel Print, Chennai', unitCost: 140, due: '2026-11-28', status: 'received', split: [90, 70, 60, 30] },
    ];
    const trade = [
      { id: 'T-201', shop: 'Champaca Bookstore', city: 'Bengaluru', email: 'orders@champaca.example', discount: 35, status: 'enquiry', lines: [{ bookId: id(0), format: 'paperback', qty: 25 }, { bookId: id(2), format: 'hardcover', qty: 8 }] },
      { id: 'T-200', shop: 'The Hill Library', city: 'Shillong', email: 'desk@hilllibrary.example', discount: 40, status: 'confirmed', lines: [{ bookId: id(13), format: 'paperback', qty: 40 }] },
      { id: 'T-199', shop: 'Fort Road Books', city: 'Kochi', email: 'buy@fortroad.example', discount: 30, status: 'paid', lines: [{ bookId: id(9), format: 'paperback', qty: 15 }] },
    ];
    const submissions = [
      { id: 'M-41', name: 'Sunita Rao', email: 'sunita@example.com', title: 'The Weighbridge', genre: 'Fiction', words: 78000, hoursAgo: 6, status: 'new', synopsis: 'A weighbridge clerk notices the same truck crossing twice a night for a year.' },
      { id: 'M-40', name: 'Daniel Lepcha', email: 'daniel@example.com', title: 'Cardamom Country', genre: 'Non-fiction', words: 61000, hoursAgo: 50, status: 'new', synopsis: 'Four harvests with Lepcha farmers in north Sikkim.' },
      { id: 'M-39', name: 'Aisha Merchant', email: 'aisha@example.com', title: 'Small Hours, Small Rivers', genre: 'Poetry', words: 9000, hoursAgo: 120, status: 'reading', synopsis: 'Poems about night shifts at a Surat hospital.' },
    ];
    return { contracts, printRuns, trade, submissions, settings: { ...DEFAULT_SETTINGS }, notes: {}, orderCount: orders.length };
  }

  const api = {
    FORMATS, DEFAULT_SETTINGS, TRADE_FLOW, contractErrors, statement, pay, customers, salesReport,
    newPrintRun, receivePrintRun, newTrade, tradeTotal, nextTrade, advanceTrade, decide, settingsErrors, createBusiness,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFBusiness = api;
})(typeof window !== 'undefined' ? window : globalThis);
