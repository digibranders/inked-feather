/* Rules for the publishing side of the business: royalties, customers, reports, printing, trade and submissions.
   Sample records only. Rates, taxes and terms are assumptions to be replaced by the real contracts. */
(function (root) {
  'use strict';

  const PRINT = ['hardcover', 'paperback'];
  const FORMATS = [...PRINT, 'ebook'];
  const DEFAULT_RATES = { hardcover: 10, paperback: 7.5, ebook: 25 };
  const DEFAULT_SETTINGS = { tds: 10, gstin: '', address: '' };
  const TRADE_FLOW = ['enquiry', 'quoted', 'confirmed', 'dispatched', 'paid'];
  const TRADE_CANCELLABLE = ['enquiry', 'quoted', 'confirmed'];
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

  /* ---- what was actually sold ---- */
  /* Orders from the real server say what each line's discount is. Sample orders share it by value, the last line taking the rounding. */
  function netLines(order) {
    if (order.lines.every((l) => Number.isFinite(l.discount))) return order.lines.map((l) => ({ ...l, value: l.unit * l.qty - l.discount }));
    let left = order.discount || 0;
    return order.lines.map((line, i) => {
      const gross = line.unit * line.qty;
      const off = !left ? 0 : i === order.lines.length - 1 ? left : Math.round((order.discount * gross) / order.subtotal);
      left -= off;
      return { ...line, value: gross - off };
    });
  }

  /* After a return the e-books stay with the reader, so they remain sold. */
  const keptLines = (order) => {
    if (!['refunded', 'return_received'].includes(order.status) || order.voided || order.undelivered) return [];
    /* Books the customer did not send back also stay sold. Older sample orders list none, so only the e-books stay. */
    const back = order.return && order.return.lines ? new Set(order.return.lines.map((l) => `${l.bookId}|${l.format}`)) : null;
    return netLines(order).filter((l) => l.format === 'ebook' || (back && !back.has(`${l.bookId}|${l.format}`)));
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
    orders.flatMap((o) => (o.status === 'delivered' ? netLines(o) : keptLines(o))).filter((l) => own.has(l.bookId)).forEach((l) => {
      const key = `${l.bookId}|${l.format}`;
      const row = totals.get(key) || { bookId: l.bookId, title: own.get(l.bookId).title, format: l.format, copies: 0, value: 0 };
      row.copies += l.qty;
      row.value += l.value;
      totals.set(key, row);
    });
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
  const customerKey = (o) => (o.phone ? `p:${o.phone}` : o.email ? `e:${o.email}` : `${o.customer}|${o.pincode}`);

  function customers(orders) {
    const people = new Map();
    orders.forEach((o) => {
      /* The same person is matched by phone, then by email, whatever name they typed. */
      const key = customerKey(o);
      const person = people.get(key) || { key, name: o.customer, city: o.city, pincode: o.pincode, phone: o.phone || '', email: o.email || '', orders: 0, spent: 0, returns: 0, last: o.placed };
      if (o.placed > person.last) { person.name = o.customer; person.city = o.city; }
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
    orders.filter((o) => new Date(o.placed) >= since).forEach((o) => (UNSOLD.includes(o.status) ? keptLines(o) : netLines(o)).forEach((l) => {
      const book = byId.get(l.bookId);
      if (!book) return;
      const name = by === 'book' ? book.title : by === 'author' ? book.author : by === 'warehouse' ? (o.warehouse || 'download') : l.format;
      const row = rows.get(name) || { name, copies: 0, revenue: 0 };
      row.copies += l.qty;
      row.revenue += l.value;
      rows.set(name, row);
    }));
    return [...rows.values()].sort((a, b) => b.revenue - a.revenue);
  }

  /* ---- print runs ---- */
  function newPrintRun({ bookId, format, qty, printer = '', unitCost = 0, due = '' }, { books, today } = {}) {
    if (!bookId) throw new RangeError('Choose a book');
    if (!PRINT.includes(format)) throw new RangeError('Only printed editions are printed');
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000) throw new RangeError('Say how many copies, from 1 to 100,000');
    if (!String(printer).trim()) throw new RangeError('Name the printer');
    if (!(unitCost >= 0)) throw new RangeError('Cost per copy cannot be negative');
    if (!due) throw new RangeError('Give the date the copies are due');
    if (today && due < today) throw new RangeError('The due date is in the past');
    const book = books && books.find((b) => b.id === bookId);
    if (books && !book?.prices[format]) throw new RangeError(`This book has no ${format} edition`);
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
  /* The quoted price stays with the order, whatever the book costs later. */
  const priced = (lines, books) => lines.map((l) => ({ ...l, unit: books.find((b) => b.id === l.bookId).prices[l.format] }));

  function newTrade({ shop, city, email, discount, lines }, books) {
    if (!String(shop || '').trim()) throw new RangeError('Name the shop or library');
    if (!String(city || '').trim()) throw new RangeError('Say which city');
    if (!EMAIL.test(String(email || ''))) throw new RangeError('Enter a valid email address');
    if (!(discount >= 0 && discount <= 55)) throw new RangeError('The trade discount is from 0 to 55 percent');
    const clean = lines.filter((l) => l.qty > 0);
    if (!clean.length || clean.some((l) => !books.find((b) => b.id === l.bookId)?.prices[l.format])) throw new RangeError('Choose a book and an edition it is sold in');
    if (clean.some((l) => !Number.isInteger(l.qty)) || sum(clean, (l) => l.qty) < TRADE_MINIMUM) throw new RangeError(`Trade orders start at ${TRADE_MINIMUM} copies`);
    return { shop: shop.trim(), city: city.trim(), email: email.trim(), discount, lines: priced(clean, books), status: 'enquiry' };
  }

  const tradeTotal = (trade) => Math.round(sum(trade.lines, (l) => l.unit * l.qty) * (1 - trade.discount / 100));
  const nextTrade = (status) => (TRADE_FLOW.includes(status) ? TRADE_FLOW[TRADE_FLOW.indexOf(status) + 1] || null : null);

  /* Copies for a trade order come from whichever warehouses hold the most. */
  function takeTradeStock(books, lines) {
    const wanted = new Map();
    lines.forEach((l) => wanted.set(`${l.bookId}|${l.format}`, (wanted.get(`${l.bookId}|${l.format}`) || 0) + l.qty));
    const picks = [...wanted].map(([key, qty]) => {
      const [bookId, format] = key.split('|');
      const book = books.find((b) => b.id === bookId);
      const copies = (book && book.stock[format]) || [];
      const held = sum(copies, (n) => n);
      if (held < qty) throw new RangeError(`Only ${held} copies of ${book ? book.title : bookId} are in stock. Order a print run first.`);
      return { copies, qty };
    });
    picks.forEach(({ copies, qty }) => {
      for (let left = qty; left > 0;) {
        const fullest = copies.indexOf(Math.max(...copies));
        const take = Math.min(left, copies[fullest]);
        copies[fullest] -= take;
        left -= take;
      }
    });
  }

  function advanceTrade(trade, books) {
    const next = trade.status === 'cancelled' ? null : nextTrade(trade.status);
    if (!next) throw new RangeError('This order is already finished');
    if (next === 'dispatched') takeTradeStock(books, trade.lines);
    trade.status = next;
    return trade;
  }

  function cancelTrade(trade) {
    if (!TRADE_CANCELLABLE.includes(trade.status)) throw new RangeError(`A ${trade.status} order cannot be cancelled`);
    trade.status = 'cancelled';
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

  /* ---- a new warehouse ---- */
  const CUTOFF = /^(12 noon|([1-9]|1[0-2]) (am|pm))$/;
  function warehouseErrors({ id, city, state, zones, cutoff }, existing) {
    const errors = [];
    if (!/^[a-z]{2,4}$/.test(id)) errors.push('The short code is 2 to 4 letters');
    else if (existing.some((w) => w.id === id)) errors.push('A warehouse with that short code already exists');
    if (String(city || '').trim().length < 2) errors.push('Enter the city');
    if (String(state || '').trim().length < 2) errors.push('Enter the state, as it is written on tax invoices');
    if (!zones.length) errors.push('Give it at least one pincode area');
    zones.forEach((d) => { if (existing.some((w) => w.zones.includes(d))) errors.push(`Pincodes starting with the first digit ${d} already belong to another warehouse. Free that digit first`); });
    if (!CUTOFF.test(cutoff)) errors.push('Write the cut-off time like 2 pm or 12 noon');
    return [...new Set(errors)];
  }

  /* ---- discount codes ---- */
  function offerErrors({ code, kind, value, minOrder, subject }) {
    const errors = [];
    if (!/^[A-Z0-9]{4,16}$/.test(code)) errors.push('Use 4 to 16 letters or numbers for the code');
    if (!['percent', 'amount', 'delivery'].includes(kind)) errors.push('Choose what kind of code this is');
    else if (kind === 'percent' && !(Number.isInteger(value) && value >= 1 && value <= 90)) errors.push('Percent off must be from 1 to 90');
    else if (kind === 'amount' && !(Number.isInteger(value) && value >= 1 && value <= 100000)) errors.push('Enter the rupees off as a whole number');
    if (!Number.isInteger(minOrder) || minOrder < 0) errors.push('The minimum order is a whole number of rupees, or 0');
    if (subject && subject.length > 40) errors.push('That subject is too long');
    return errors;
  }

  /* ---- home page ---- */
  const isLive = (b) => b.status !== 'draft';

  /* Titles typed one per line, matched to live books. Each book is used once. */
  function matchTitles(text, books) {
    const norm = (t) => String(t).replace(/\s+/g, ' ').trim().toLowerCase();
    const ids = [];
    const unknown = [];
    String(text || '').split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).forEach((line) => {
      const book = books.find((b) => isLive(b) && norm(b.title) === norm(line));
      if (!book) unknown.push(line);
      else if (!ids.includes(book.id)) ids.push(book.id);
    });
    return { ids, unknown };
  }

  function homeErrors({ featured, picks = [], collections = [] }, books) {
    const errors = [];
    const live = (id) => books.some((b) => b.id === id && isLive(b));
    if (featured && !live(featured)) errors.push('The featured book must be a live book');
    if (picks.length > 8) errors.push('Pick up to 8 books for New this season');
    if (picks.some((id) => !live(id))) errors.push('New this season can only hold live books');
    if (collections.length > 3) errors.push('You can have 3 collections at most');
    collections.forEach((c) => {
      const name = String(c.title || '').trim();
      if (name.length < 3 || name.length > 40) errors.push('Give each collection a name of 3 to 40 characters');
      if (c.ids.length < 2) errors.push(`${name || 'A collection'} needs at least 2 books`);
      if (c.ids.length > 8) errors.push(`${name || 'A collection'} can hold up to 8 books`);
    });
    return errors;
  }

  /* ---- bulk import and export of books ---- */
  const CSV_COLUMNS = ['title', 'author', 'subject', 'pages', 'year', 'isbn', 'hsn', 'hardcover', 'paperback', 'ebook', 'status'];

  /* A leading = + - or @ would run as a formula when the file is opened in a spreadsheet. */
  const csvCell = (value) => {
    const text = String(value ?? '');
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };

  function booksCsv(list) {
    const price = (b, f) => (b.prices && b.prices[f]) || '';
    const row = (b) => [b.title, b.author, b.genre, b.pages, b.year, b.isbn || '', b.hsn || '', price(b, 'hardcover'), price(b, 'paperback'), price(b, 'ebook'), b.status === 'draft' ? 'draft' : 'live'].map(csvCell).join(',');
    return [CSV_COLUMNS.join(','), ...list.map(row)].join('\n');
  }

  function parseCsv(text) {
    const source = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < source.length; i += 1) {
      const c = source[i];
      if (quoted) {
        if (c === '"' && source[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
        if (c === '\r' && source[i + 1] === '\n') i += 1;
        row.push(cell);
        if (row.some((x) => x.trim())) rows.push(row);
        row = [];
        cell = '';
      } else cell += c;
    }
    if (quoted) throw new RangeError('A quote in the file is never closed');
    row.push(cell);
    if (row.some((x) => x.trim())) rows.push(row);
    if (!rows.length) throw new RangeError('The file is empty');
    const header = rows[0].map((h) => h.trim().toLowerCase());
    return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
  }

  /* Reads the rows without changing anything: what would be added, what would change, and what cannot be used. */
  function planImport(rows, books, authors, bookErrors) {
    const plan = { create: [], update: [], unchanged: 0, rejected: [] };
    const taken = new Set(books.map((b) => b.id));
    const slugOf = (title) => {
      const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'book';
      let id = base;
      for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
      taken.add(id);
      return id;
    };
    const whole = (v) => (v === '' ? undefined : Number(v));
    rows.forEach((row, index) => {
      const line = index + 2;
      const title = (row.title || '').trim();
      const prices = {};
      ['hardcover', 'paperback', 'ebook'].forEach((f) => { if (row[f]) prices[f] = Number(row[f]); });
      const found = books.find((b) => (row.isbn && b.isbn === row.isbn) || b.title.toLowerCase() === title.toLowerCase());
      const fields = { title, author: row.author || (found && found.author) || '', genre: row.subject || undefined, pages: whole(row.pages), year: whole(row.year), isbn: row.isbn || undefined, hsn: row.hsn || undefined };
      const base = found || { prices: {}, status: 'draft', blurb: '', stock: {} };
      const book = { ...base, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), prices: { ...base.prices, ...prices } };
      if (!book.hsn) book.hsn = hsnFallback(book.genre);
      const problems = [];
      if (!title) problems.push('There is no title');
      else if (/^[=+@]/.test(title)) problems.push('The title starts with a symbol that spreadsheets read as a formula');
      if (!authors.some((a) => a.name === book.author)) problems.push(`There is no author called "${book.author}". Add the author first`);
      if (title) problems.push(...bookErrors(book));
      if (problems.length) { plan.rejected.push({ line, row, problems: [...new Set(problems)] }); return; }
      if (!found) { plan.create.push({ ...book, id: slugOf(title), seed: 0, added: true, status: 'draft' }); return; }
      if (JSON.stringify(found) === JSON.stringify(book)) plan.unchanged += 1; else plan.update.push({ before: found, book });
    });
    return plan;
  }
  const hsnFallback = (genre) => (genre === 'Children' ? '4903' : '4901');

  /* ---- GST register ---- */
  const NOT_A_SALE = ['cancelled', 'pending_payment', 'refunded'];
  const cents = (n) => Math.round(n * 100) / 100;

  /* Orders that gave rise to an invoice in a calendar month (month is 0 to 11). */
  const monthlyInvoices = (orders, year, month) => orders.filter((o) => {
    const placed = new Date(o.placed);
    const sold = !NOT_A_SALE.includes(o.status) || (o.status === 'refunded' && o.partialReturn && !o.voided);
    return sold && placed.getFullYear() === year && placed.getMonth() === month;
  });

  /* Taxable value and tax by HSN and rate. Tax inside a state splits equally into CGST and SGST; between states it is IGST. */
  function gstSummary(bills) {
    const rows = new Map();
    bills.forEach((bill) => bill.lines.forEach((l) => {
      const key = `${l.hsn}|${l.rate}`;
      const row = rows.get(key) || { hsn: l.hsn, rate: l.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
      const half = cents(l.tax / 2);
      row.taxable = cents(row.taxable + l.taxable);
      if (bill.intraState) { row.cgst = cents(row.cgst + half); row.sgst = cents(row.sgst + (l.tax - half)); } else row.igst = cents(row.igst + l.tax);
      row.total = cents(row.taxable + row.cgst + row.sgst + row.igst);
      rows.set(key, row);
    }));
    const list = [...rows.values()].sort((a, b) => a.hsn.localeCompare(b.hsn));
    return { rows: list, invoices: bills.length, taxable: cents(sum(list, (r) => r.taxable)), tax: cents(sum(list, (r) => r.cgst + r.sgst + r.igst)) };
  }

  /* ---- activity history: who did what, newest first, the last 300 only ---- */
  const ACTIVITY_LIMIT = 300;
  function logActivity(log, { who, what, where = '', at = new Date().toISOString() }) {
    if (!String(who || '').trim()) throw new RangeError('Say who did it');
    if (!String(what || '').trim()) throw new RangeError('Say what was done');
    log.unshift({ who: String(who).trim(), what: String(what).trim(), where: String(where).trim(), at });
    log.length = Math.min(log.length, ACTIVITY_LIMIT);
    return log;
  }

  /* ---- settings ---- */
  /* The first digit of a pincode decides which warehouse serves it. Written as "1, 2" or "12". */
  const parseZones = (text) => [...new Set(String(text || '').match(/[1-9]/g) || [])];

  function settingsErrors({ shippingFee, freeFrom, codLimit, tds, gstin, zones }) {
    const errors = [];
    if (shippingFee !== undefined && (!Number.isInteger(shippingFee) || shippingFee < 0)) errors.push('Delivery fee is a whole number of rupees, or 0');
    if (freeFrom !== undefined && (!Number.isInteger(freeFrom) || freeFrom < 0)) errors.push('Free delivery level is a whole number of rupees');
    if (codLimit !== undefined && (!Number.isInteger(codLimit) || codLimit < 0)) errors.push('Cash on delivery limit is a whole number of rupees, or 0 for none');
    if (zones) {
      const owner = new Map();
      Object.entries(zones).forEach(([id, digits]) => {
        if (!digits.length) errors.push('Every warehouse needs at least one pincode area');
        digits.forEach((d) => {
          if (owner.has(d) && owner.get(d) !== id) errors.push(`Pincodes starting with the first digit ${d} are given to two warehouses`);
          owner.set(d, id);
        });
      });
    }
    if (!(tds >= 0 && tds <= 30)) errors.push('Tax deducted is from 0 to 30 percent');
    if (gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin)) errors.push('That GSTIN does not have the 15-character format');
    return errors;
  }

  /* ---- sample records ---- */
  function createBusiness(D, orders) {
    /* A new shop has no books yet, so there is nothing to make samples from. */
    if (!D.BOOKS.length) return { contracts: [], printRuns: [], trade: [], submissions: [], settings: { ...DEFAULT_SETTINGS }, notes: {}, orderCount: orders.length };
    const advances = [1500, 0, 2500, 0, 800, 0, 0, 1200];
    const contracts = D.AUTHORS.map((a, i) => ({ authorId: a.id, author: a.name, rates: { ...DEFAULT_RATES }, advance: advances[i % advances.length], payouts: [] }));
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
    trade.forEach((t) => { t.lines = priced(t.lines, D.BOOKS); });
    return { contracts, printRuns, trade, submissions, settings: { ...DEFAULT_SETTINGS }, notes: {}, orderCount: orders.length };
  }

  const api = {
    FORMATS, DEFAULT_SETTINGS, TRADE_FLOW, netLines, keptLines, contractErrors, statement, pay, customers, customerKey, salesReport,
    newPrintRun, receivePrintRun, newTrade, tradeTotal, nextTrade, advanceTrade, cancelTrade, decide, settingsErrors, parseZones, monthlyInvoices, gstSummary, logActivity, warehouseErrors, offerErrors, matchTitles, homeErrors, booksCsv, parseCsv, planImport, createBusiness,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFBusiness = api;
})(typeof window !== 'undefined' ? window : globalThis);
