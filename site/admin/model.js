/* Admin sample data and rules. Nothing here talks to a server: it is the shape a real admin API would return. */
(function (root) {
  'use strict';

  const FLOW = ['paid', 'packed', 'shipped', 'delivered'];
  const CANCELLABLE = ['pending_payment', 'paid', 'packed'];
  const LOW_STOCK = 15;
  const COURIERS = ['Delhivery', 'Blue Dart', 'India Post', 'Shiprocket'];
  const RETURN_REASONS = ['Arrived damaged', 'Wrong book sent', 'Printing fault', 'Changed my mind'];

  /* GST as understood at the time of writing. An accountant must confirm these before real invoices go out. */
  const TAX = {
    4901: { rate: 0, label: 'Printed books' },
    4903: { rate: 0, label: 'Children’s picture books' },
    998431: { rate: 0.05, label: 'E-books' },
  };
  const WAREHOUSE_STATE = { del: 'Haryana', bom: 'Maharashtra', blr: 'Karnataka', ccu: 'West Bengal' };
  const SELLER = { name: 'Inked Feather Publication', address: 'Registered office address to be added', gstin: 'GSTIN to be added' };

  /* Invented customers for design review. */
  const PEOPLE = [
    ['Ananya Iyer', 'Chennai', '600004', 'Tamil Nadu', '14 Luz Church Road, Mylapore'],
    ['Rohit Malhotra', 'New Delhi', '110016', 'Delhi', 'C-42 Hauz Khas'],
    ['Sara Fernandes', 'Panaji', '403001', 'Goa', '7 Rua de Ourem, Fontainhas'],
    ['Vikram Rathore', 'Jaipur', '302004', 'Rajasthan', '23 Adarsh Nagar'],
    ['Priya Nair', 'Kochi', '682020', 'Kerala', '5 Panampilly Avenue'],
    ['Aditya Banerjee', 'Kolkata', '700029', 'West Bengal', '18 Southern Avenue'],
    ['Meher Contractor', 'Mumbai', '400050', 'Maharashtra', '31 Pali Hill, Bandra West'],
    ['Harpreet Kaur', 'Chandigarh', '160019', 'Chandigarh', 'House 212, Sector 19'],
    ['Karthik Reddy', 'Hyderabad', '500034', 'Telangana', '8-2 Banjara Hills Road 3'],
    ['Lalita Das', 'Guwahati', '781003', 'Assam', '12 Zoo Road Tiniali'],
    ['Naveen Shetty', 'Mangaluru', '575001', 'Karnataka', '9 Balmatta Road'],
    ['Zoya Khan', 'Lucknow', '226001', 'Uttar Pradesh', '44 Hazratganj'],
    ['Deepak Joshi', 'Pune', '411004', 'Maharashtra', '3 Prabhat Road, Lane 7'],
    ['Ritika Sen', 'Bengaluru', '560038', 'Karnataka', '126 100 Feet Road, Indiranagar'],
    ['Ishaan Mehta', 'Ahmedabad', '380009', 'Gujarat', '2 Swastik Society, Navrangpura'],
  ];

  const ROLES = {
    owner: { label: 'Owner', does: 'Everything, including staff' },
    operations: { label: 'Operations', does: 'Orders, stock, print runs, trade, customers and messages' },
    catalogue: { label: 'Catalogue', does: 'Books, authors, submissions, reviews, offers and store pages' },
    accounts: { label: 'Accounts', does: 'Payments, royalties, reports, trade and refunds' },
    author: { label: 'Author', does: 'Their own books, sales and royalty statements' },
  };
  /* The server must enforce the same table. Hiding a button is not security. */
  const PERMISSIONS = {
    author: ['own'],
    operations: ['overview', 'orders.view', 'orders.fulfil', 'orders.manage', 'inventory.view', 'inventory.move', 'print', 'trade', 'customers', 'messages'],
    catalogue: ['overview', 'books.view', 'books.edit', 'reviews', 'offers', 'submissions', 'content'],
    accounts: ['overview', 'orders.view', 'orders.refund', 'sales.view', 'payments.view', 'payments.record', 'royalties', 'customers', 'trade'],
  };
  /* What a custom role may be given. The owner's own powers (staff, settings, activity) are never on this list. */
  const PERMISSION_LABELS = [
    ['overview', 'See the overview'], ['orders.view', 'See orders'], ['orders.fulfil', 'Pack and ship orders'], ['orders.manage', 'Cancel orders and decide returns'], ['orders.refund', 'Issue refunds'],
    ['payments.view', 'See payments'], ['payments.record', 'Record payments received'], ['sales.view', 'See sales and GST reports'], ['inventory.view', 'See stock'], ['inventory.move', 'Move stock'],
    ['books.view', 'See books and authors'], ['books.edit', 'Edit books and authors'], ['reviews', 'Moderate reviews'], ['offers', 'Make offers'], ['content', 'Edit store pages and the home page'],
    ['submissions', 'Read manuscripts'], ['messages', 'Answer customer messages'], ['customers', 'See customers'], ['trade', 'Handle trade orders'], ['print', 'Manage print runs'], ['royalties', 'Manage royalties'],
  ];

  function defineRole({ label, permissions }) {
    const name = String(label || '').trim();
    if (name.length < 3 || name.length > 30) throw new RangeError('Give the role a name of 3 to 30 characters');
    const allowed = PERMISSION_LABELS.map(([id]) => id);
    if (!Array.isArray(permissions) || !permissions.length) throw new RangeError('Choose at least one thing this role can do');
    if (permissions.some((p) => !allowed.includes(p))) throw new RangeError('That permission cannot be given to a role');
    if (Object.values(ROLES).some((r) => r.label.toLowerCase() === name.toLowerCase())) throw new RangeError('A role with that name already exists');
    const key = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    const names = PERMISSION_LABELS.filter(([id]) => permissions.includes(id)).map(([, text]) => text.toLowerCase());
    ROLES[key] = { label: name, does: `${names.slice(0, 4).join(', ').replace(/^./, (c) => c.toUpperCase())}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`, custom: true };
    PERMISSIONS[key] = [...permissions];
    return { key, ...ROLES[key] };
  }

  function removeRole(staff, key) {
    if (!ROLES[key]) throw new RangeError('That role no longer exists');
    if (!ROLES[key].custom) throw new RangeError('A built in role cannot be removed');
    if (staff.some((s) => s.role === key)) throw new RangeError('Someone still has this role. Give them another role first');
    delete ROLES[key];
    delete PERMISSIONS[key];
  }

  const can = (role, permission) => role === 'owner' || (PERMISSIONS[role] || []).includes(permission);

  const STAFF = [
    ['Publisher admin', 'owner@inkedfeather.example', 'owner'],
    ['Ramesh Yadav', 'packing@inkedfeather.example', 'operations'],
    ['Leela Varghese', 'editor@inkedfeather.example', 'catalogue'],
    ['Farhan Sheikh', 'accounts@inkedfeather.example', 'accounts'],
  ];

  /* A small repeatable generator, so the same sample data appears on every load and in tests. */
  function random(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const pick = (next, list) => list[Math.floor(next() * list.length)];
  const addHours = (date, hours) => new Date(date.getTime() + hours * 3600000);
  const isPrint = (line) => line.format !== 'ebook';

  const statusFor = (daysAgo, next) => {
    const roll = next();
    if (daysAgo === 0) return roll < 0.75 ? 'paid' : roll < 0.9 ? 'packed' : 'pending_payment';
    if (daysAgo <= 2) return roll < 0.3 ? 'packed' : roll < 0.95 ? 'shipped' : 'cancelled';
    if (roll < 0.05) return 'cancelled';
    if (roll < 0.08) return 'return_requested';
    if (roll < 0.1) return 'refunded';
    if (roll < 0.12) return 'rto';
    return daysAgo <= 4 && roll < 0.4 ? 'shipped' : 'delivered';
  };

  function createOrders(D, next) {
    const orders = [];
    /* The store numbers its own orders from 10481, so the samples start well clear of them. */
    let number = 50000;
    for (let daysAgo = 29; daysAgo >= 0; daysAgo -= 1) {
      const count = daysAgo === 0 ? 14 : 4 + Math.floor(next() * 7) + Math.floor((29 - daysAgo) / 9);
      for (let i = 0; i < count; i += 1) {
        const lines = [];
        const lineCount = next() < 0.72 ? 1 : next() < 0.8 ? 2 : 3;
        while (lines.length < lineCount) {
          const book = pick(next, D.BOOKS);
          const format = pick(next, Object.keys(book.prices));
          if (!lines.some((l) => l.bookId === book.id)) lines.push({ bookId: book.id, format, qty: next() < 0.9 ? 1 : 2, unit: book.prices[format] });
        }
        const [customer, city, pincode, state, street] = pick(next, PEOPLE);
        const subtotal = lines.reduce((sum, l) => sum + l.unit * l.qty, 0);
        const discount = next() < 0.18 ? Math.round(subtotal * D.OFFER.rate) : 0;
        const printed = lines.some(isPrint);
        const shipping = printed && subtotal - discount < D.FREE_SHIPPING_FROM ? D.SHIPPING_FEE : 0;
        const day = new Date(D.TODAY.getFullYear(), D.TODAY.getMonth(), D.TODAY.getDate() - daysAgo);
        const placed = addHours(day, 8 + (i / count) * 12 + next() * 0.4);
        const status = printed ? statusFor(daysAgo, next) : 'delivered';
        number += 1;
        const order = {
          id: `IF-${number}`, placed: placed.toISOString(), customer, city, pincode, state, street, lines, subtotal, discount, shipping,
          total: subtotal - discount + shipping,
          payment: next() < 0.62 ? 'UPI' : next() < 0.6 ? 'Card' : 'Cash on delivery',
          warehouse: printed ? D.homeWarehouse(pincode).id : null,
          status, events: [], shipment: null, return: null,
        };
        /* A download cannot be paid for at the door. */
        if (!printed && order.payment === 'Cash on delivery') order.payment = 'UPI';
        if (printed && ['shipped', 'delivered', 'return_requested', 'rto'].includes(status)) {
          order.shipment = { courier: pick(next, COURIERS), tracking: `IF${number}${1000 + Math.floor(next() * 9000)}` };
        }
        if (status === 'return_requested') order.return = { reason: pick(next, RETURN_REASONS), note: '' };
        if (status === 'refunded') {
          order.refunded = refundDue(order);
          if (order.payment === 'Cash on delivery') order.remittance = { reference: `UTR${70000000 + number}` };
        }
        /* Couriers pass cash on about a week after delivery; one of them has fallen behind. */
        if (order.payment === 'Cash on delivery' && status === 'delivered' && printed && daysAgo > 10 && !(order.shipment.courier === 'India Post' && daysAgo < 22)) {
          order.remittance = { reference: `UTR${70000000 + number}` };
        }
        orders.push(order);
      }
    }
    return orders.reverse();
  }

  const REVIEW_TEXT = [
    [5, 'Read it in two sittings. The paper is lovely and it arrived flat.'],
    [4, 'Good book, though the delivery took a day longer than promised.'],
    [5, 'Bought one for my mother and then another for myself.'],
    [2, 'The corner of the hardcover was bent when it reached me.'],
    [4, 'Quiet and careful writing. The middle drags a little.'],
    [3, 'The e-book had two odd line breaks in chapter four.'],
  ];

  function createStore(D) {
    const next = random(1412);
    const orders = createOrders(D, next);
    const reviews = REVIEW_TEXT.map(([rating, text], i) => ({
      id: `R-${301 + i}`, bookId: D.BOOKS[(i * 7 + 2) % D.BOOKS.length].id, rating, text,
      reviewer: PEOPLE[(i * 4 + 1) % PEOPLE.length][0], hoursAgo: 3 + i * 9, state: 'pending',
    }));
    const offers = [
      { code: D.OFFER.code, detail: `${D.OFFER.rate * 100}% off a first order`, used: orders.filter((o) => o.discount).length, ends: 'No end date', active: true, rate: D.OFFER.rate },
      { code: 'MONSOON15', detail: '15% off poetry', used: 212, ends: '30 Sep 2026', active: false, expired: true, sample: true },
      { code: 'BOXSET200', detail: '₹200 off three hardcovers', used: 37, ends: '31 Dec 2026', active: true, sample: true },
    ];
    const staff = STAFF.map(([name, email, role], i) => ({ id: `s${i + 1}`, name, email, role, active: true }));
    /* A sample author who can sign in to see only their own books and statements. */
    staff.push({ id: `s${staff.length + 1}`, name: D.AUTHORS[0].name, email: 'author@inkedfeather.example', role: 'author', authorId: D.AUTHORS[0].id, active: true });
    return { orders, reviews, offers, staff };
  }

  /* ---- order rules ---- */
  function move(order, status) {
    order.events.push({ from: order.status, to: status });
    order.status = status;
    return order;
  }

  const nextStatus = (status) => (FLOW.includes(status) ? FLOW[FLOW.indexOf(status) + 1] || null : null);

  function advance(order) {
    const to = nextStatus(order.status);
    if (!to) throw new RangeError(`A ${order.status} order cannot move forward`);
    if (to === 'shipped') throw new RangeError('Add the courier and tracking number to ship this order');
    return move(order, to);
  }

  /* Copies leave the order's warehouse. Every line is checked first, so a short one changes nothing. */
  const lineWarehouse = (order, line, warehouses) => warehouses.findIndex((w) => w.id === (line.warehouseId || order.warehouse));

  function takeStock(books, order, warehouses) {
    /* Orders from the store set their copies aside when they were placed. */
    if (order.reserved) return;
    const picks = order.lines.filter(isPrint).map((line) => ({ line, book: books.find((b) => b.id === line.bookId), at: lineWarehouse(order, line, warehouses) })).filter((p) => p.at >= 0);
    picks.forEach(({ line, book, at }) => {
      const copies = book && book.stock[line.format] ? book.stock[line.format][at] : 0;
      if (copies < line.qty) throw new RangeError(`Not enough copies of ${book ? book.title : line.bookId} in ${warehouses[at].city}. Move stock there first.`);
    });
    picks.forEach(({ line, book, at }) => { book.stock[line.format][at] -= line.qty; });
  }

  function ship(order, { courier, tracking }, books, warehouses) {
    if (order.status !== 'packed') throw new RangeError('Only a packed order can be shipped');
    if (!COURIERS.includes(courier)) throw new RangeError('Choose a courier from the list');
    const number = String(tracking || '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z0-9]{8,20}$/.test(number)) throw new RangeError('The tracking number is 8 to 20 letters and digits');
    if (books) takeStock(books, order, warehouses);
    order.shipment = { courier, tracking: number };
    return move(order, 'shipped');
  }

  function cancel(order, books, warehouses) {
    if (!CANCELLABLE.includes(order.status)) throw new RangeError(`A ${order.status} order cannot be cancelled`);
    /* Copies set aside for this order go back on the shelf. */
    if (books && order.reserved) { restock(books, order, warehouses); order.reserved = false; }
    /* Money already taken online has to go back. */
    if (order.status !== 'pending_payment' && order.payment !== 'Cash on delivery') order.refundOwed = order.total;
    return move(order, 'cancelled');
  }

  function expect(order, status, message) {
    if (order.status !== status) throw new RangeError(message);
  }

  function approveReturn(order) {
    expect(order, 'return_requested', 'There is no return waiting on this order');
    return move(order, 'return_approved');
  }

  function rejectReturn(order, reason) {
    expect(order, 'return_requested', 'There is no return waiting on this order');
    if (!String(reason || '').trim()) throw new RangeError('Give the customer a reason');
    order.return = { ...order.return, rejected: String(reason).trim() };
    return move(order, 'delivered');
  }

  function closeReturn(order) {
    expect(order, 'return_approved', 'Only an approved return can be closed');
    return move(order, 'delivered');
  }

  function markUndelivered(order) {
    expect(order, 'shipped', 'Only a shipped parcel can come back undelivered');
    order.undelivered = true;
    return move(order, 'rto');
  }

  function receiveReturn(order) {
    if (!['return_approved', 'rto'].includes(order.status)) throw new RangeError('No parcel is expected back for this order');
    return move(order, 'return_received');
  }

  const lineKey = (l) => `${l.bookId}|${l.format}`;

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

  /* The printed books a return covers: those the customer named, or every printed book when no list was given. */
  const returnedLines = (order) => (order.return && order.return.lines ? order.return.lines : order.lines.filter(isPrint));
  const isPartialReturn = (order) => {
    if (!order.return || !order.return.lines) return false;
    const back = new Set(order.return.lines.map(lineKey));
    return order.lines.filter(isPrint).some((l) => !back.has(lineKey(l)));
  };

  /* E-books cannot be sent back, so their share of the total stays. Cash on delivery that never arrived was never paid. */
  function refundDue(order) {
    if (order.undelivered && order.payment === 'Cash on delivery') return 0;
    /* One of several books back: that book, at what was paid for it. Delivery stays with the order. */
    if (isPartialReturn(order)) {
      const back = new Set(order.return.lines.map(lineKey));
      return netLines(order).filter((l) => back.has(lineKey(l))).reduce((sum, l) => sum + l.value, 0);
    }
    const digital = order.lines.filter((l) => !isPrint(l)).reduce((sum, l) => sum + l.unit * l.qty, 0);
    if (!digital) return order.total;
    return order.total - (digital - Math.round((order.discount * digital) / order.subtotal));
  }

  /* What accounts still has to send back on this order. */
  function amountToRefund(order) {
    /* The real server says what is owed. */
    if (order.owed !== undefined) return order.owed;
    if (order.status === 'cancelled') return order.refundOwed || 0;
    return order.status === 'return_received' ? refundDue(order) : 0;
  }

  function refund(order) {
    if (order.status === 'cancelled' && order.refundOwed) {
      order.refunded = order.refundOwed;
      /* Nothing was delivered, so none of it counts as a sale. */
      order.voided = true;
      delete order.refundOwed;
      return move(order, 'refunded');
    }
    expect(order, 'return_received', 'The parcel is not back yet');
    const due = refundDue(order);
    if (!due) return move(order, 'cancelled');
    order.refunded = due;
    return move(order, 'refunded');
  }

  /* ---- stock ---- */
  function transfer(stock, format, from, to, qty) {
    const copies = stock[format];
    if (!copies) throw new RangeError(`There is no ${format} edition`);
    if (from === to) throw new RangeError('Choose two different warehouses');
    if (!Number.isInteger(qty) || qty < 1) throw new RangeError('Move at least 1 copy');
    if (copies[from] < qty) throw new RangeError(`There are only ${copies[from]} copies there`);
    copies[from] -= qty;
    copies[to] += qty;
    return copies;
  }

  function restock(books, order, warehouses, lines = order.lines.filter(isPrint)) {
    lines.forEach((line) => {
      const at = lineWarehouse(order, line, warehouses);
      const book = books.find((b) => b.id === line.bookId);
      if (at >= 0 && book && book.stock[line.format]) book.stock[line.format][at] += line.qty;
    });
  }

  function lowStock(books, threshold = LOW_STOCK) {
    const rows = [];
    /* Printed copies sold on another website are not ours to run out of. */
    books.filter((b) => b.status !== 'draft' && !(b.sales && b.sales.print)).forEach((book) => Object.entries(book.stock).forEach(([format, copies]) => copies.forEach((count, warehouse) => {
      if (count < threshold) rows.push({ bookId: book.id, format, warehouse, copies: count });
    })));
    return rows.sort((a, b) => a.copies - b.copies);
  }

  /* ---- staff ---- */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const keepsAnOwner = (staff, id) => staff.some((s) => s.id !== id && s.role === 'owner' && s.active);
  const member = (staff, id) => {
    const found = staff.find((s) => s.id === id);
    if (!found) throw new RangeError('That person is not on the team');
    return found;
  };

  function setRole(staff, id, role) {
    const person = member(staff, id);
    if (!ROLES[role]) throw new RangeError('Choose a role from the list');
    if (role === 'author' && !person.authorId) throw new RangeError('An author sign-in is made from the invite form, by choosing which author it is');
    if (person.role === 'owner' && role !== 'owner' && !keepsAnOwner(staff, id)) throw new RangeError('There must be at least one owner');
    person.role = role;
    return person;
  }

  function setTwoStep(staff, id, on) {
    const person = member(staff, id);
    person.twoStep = Boolean(on);
    return person;
  }

  function rename(staff, id, name) {
    const person = member(staff, id);
    const clean = String(name || '').trim();
    if (!clean) throw new RangeError('Enter your name');
    if (clean.length > 60) throw new RangeError('Keep your name to 60 characters');
    person.name = clean;
    return person;
  }

  function setActive(staff, id, active) {
    const person = member(staff, id);
    if (!active && person.role === 'owner' && !keepsAnOwner(staff, id)) throw new RangeError('There must be at least one owner');
    person.active = active;
    return person;
  }

  function invite(staff, { name, email, role, authorId }) {
    const clean = { name: String(name || '').trim(), email: String(email || '').trim().toLowerCase() };
    if (!clean.name) throw new RangeError('Enter their name');
    if (!EMAIL.test(clean.email)) throw new RangeError('Enter a valid email address');
    if (staff.some((s) => String(s.email).toLowerCase() === clean.email)) throw new RangeError('That email is already on the team');
    if (!ROLES[role]) throw new RangeError('Choose a role from the list');
    if (role === 'author' && !authorId) throw new RangeError('Choose which author this is');
    if (role !== 'author' && authorId) throw new RangeError('An author link is only for authors');
    const person = { id: `s${staff.length + 1}`, ...clean, role, active: true, ...(authorId ? { authorId } : {}) };
    staff.push(person);
    return person;
  }

  /* ---- money ---- */
  /* Assumed terms, to be replaced by the real gateway and courier contracts. */
  const FEES = { UPI: 0, Card: 0.02 };
  const GATEWAY_DAYS = 2;
  const DELIVERY_DAYS = 3;
  const REMIT_DAYS = 7;
  const daysSince = (iso, today) => Math.floor((today - new Date(iso)) / 86400000);

  function payment(order, today) {
    const none = { state: 'none', amount: 0, fee: 0, net: 0 };
    const amount = order.total;
    if (order.status === 'cancelled' && order.refundOwed) return { state: 'refund_due', amount: order.refundOwed, fee: 0, net: 0 };
    if (['cancelled', 'pending_payment'].includes(order.status)) return none;
    const cashOrder = order.payment === 'Cash on delivery';
    /* A courier still owes the cash it collected, even after the customer has been refunded. */
    const courierHolds = cashOrder && !order.remittance && !order.undelivered;
    if (order.status === 'refunded' && !courierHolds) {
      const back = order.refunded ?? refundDue(order);
      const kept = amount - back;
      if (kept <= 0 || order.voided) return { state: 'refunded', amount: back, fee: 0, net: 0 };
      const fee = Math.round(kept * (FEES[order.payment] || 0));
      return { state: 'received', amount: kept, fee, net: kept - fee };
    }
    const age = daysSince(order.placed, today);
    if (order.payment !== 'Cash on delivery') {
      const fee = Math.round(amount * (FEES[order.payment] || 0));
      return { state: age >= GATEWAY_DAYS ? 'received' : 'due', amount, fee, net: amount - fee };
    }
    if (order.undelivered) return none;
    const cash = { amount, fee: 0, net: amount };
    if (order.remittance) return { state: 'received', ...cash };
    if (!['delivered', 'return_requested', 'return_approved', 'return_received', 'refunded'].includes(order.status)) return { state: 'to_collect', ...cash };
    const held = order.deliveredAt ? daysSince(order.deliveredAt, today) : age - DELIVERY_DAYS;
    return { state: held > REMIT_DAYS ? 'overdue' : 'with_courier', ...cash };
  }

  function recordRemittance(orders, { amount, reference }) {
    if (!orders.length) throw new RangeError('Choose at least one order');
    const expected = orders.reduce((sum, o) => sum + o.total, 0);
    const ref = String(reference || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(ref)) throw new RangeError('Enter the bank reference: 6 to 30 letters and digits');
    if (amount !== expected) throw new RangeError(`These orders add up to ₹${expected.toLocaleString('en-IN')}. Untick any the courier left out.`);
    orders.forEach((o) => { o.remittance = { reference: ref }; });
    return expected;
  }

  /* ---- books ---- */
  const hsnFor = (genre) => (genre === 'Children' ? '4903' : '4901');

  function validIsbn(value) {
    const digits = String(value).replace(/[-\s]/g, '');
    if (!/^97[89]\d{10}$/.test(digits)) return false;
    return [...digits].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10 === 0;
  }

  const wholeNumber = (value, max) => Number.isInteger(value) && value > 0 && value <= max;

  function bookErrors(book) {
    const errors = [];
    if (!String(book.title || '').trim()) errors.push('Enter a title');
    if (!book.author) errors.push('Choose an author');
    const prices = Object.values(book.prices || {});
    if (!prices.length) errors.push('Give at least one format a price');
    if (prices.some((p) => !wholeNumber(p, 99999))) errors.push('Each price must be a whole number of rupees');
    if (!wholeNumber(book.pages, 5000)) errors.push('Enter the number of pages');
    if (!wholeNumber(book.year, 2100) || book.year < 1900) errors.push('Enter the publication year');
    if (book.isbn && !validIsbn(book.isbn)) errors.push('That ISBN is not valid: check the 13 digits');
    if (!/^\d{4,8}$/.test(book.hsn || '')) errors.push('The HSN code is 4 to 8 digits');
    return errors;
  }

  /* What a draft still lacks before customers can see it. */
  const missingToPublish = (book) => [
    String(book.blurb || '').trim() ? null : 'description',
    book.cover ? null : 'cover',
  ].filter(Boolean);

  /* ---- invoice ---- */
  const round = (value) => Math.round(value * 100) / 100;

  /* Prices include tax. The discount is shared across lines by value, the last line taking the rounding. */
  function invoice(D, order) {
    let left = order.discount;
    const lines = order.lines.map((line, i) => {
      const book = D.bookById(line.bookId) || { title: line.bookId };
      const gross = line.unit * line.qty;
      const off = i === order.lines.length - 1 ? left : Math.round((order.discount * gross) / order.subtotal);
      left -= off;
      const hsn = line.format === 'ebook' ? '998431' : book.hsn || hsnFor(book.genre);
      const rate = TAX[hsn] ? TAX[hsn].rate : 0;
      const amount = gross - off;
      const taxable = round(amount / (1 + rate));
      return { bookId: line.bookId, title: line.title || book.title, format: line.format, qty: line.qty, unit: line.unit, discount: off, hsn, rate, amount, taxable, tax: round(amount - taxable) };
    });
    const warehouse = order.warehouse && D.warehouseById ? D.warehouseById(order.warehouse) : null;
    const from = order.warehouse ? (warehouse && warehouse.state) || WAREHOUSE_STATE[order.warehouse] || WAREHOUSE_STATE.del : WAREHOUSE_STATE.del;
    const intraState = from === order.state;
    const tax = round(lines.reduce((sum, l) => sum + l.tax, 0));
    const half = round(tax / 2);
    const placed = new Date(order.placed);
    const fy = placed.getFullYear() - (placed.getMonth() < 3 ? 1 : 0);
    return {
      number: `IF/${String(fy).slice(2)}-${String(fy + 1).slice(2)}/${order.id.slice(3)}`,
      seller: SELLER, from, to: order.state, intraState, lines, shipping: order.shipping, total: order.total, tax,
      cgst: intraState ? half : 0, sgst: intraState ? round(tax - half) : 0, igst: intraState ? 0 : tax,
    };
  }

  /* A credit note takes back the tax on what was refunded. It refers to the invoice it corrects. */
  function creditNote(D, order) {
    if (order.status !== 'refunded') throw new RangeError('A credit note is made once the refund has been issued');
    const bill = invoice(D, order);
    const partial = isPartialReturn(order);
    const back = order.voided ? null : new Set(returnedLines(order).map(lineKey));
    const lines = bill.lines.filter((l) => (back ? back.has(lineKey(l)) : true));
    const shipping = partial ? 0 : bill.shipping;
    const tax = round(lines.reduce((sum, l) => sum + l.tax, 0));
    const half = round(tax / 2);
    const placed = new Date(order.placed);
    const fy = placed.getFullYear() - (placed.getMonth() < 3 ? 1 : 0);
    return {
      number: `CN/${String(fy).slice(2)}-${String(fy + 1).slice(2)}/${order.id.slice(3)}`, invoiceNumber: bill.number, seller: bill.seller, to: bill.to, intraState: bill.intraState,
      lines, shipping, taxable: round(lines.reduce((sum, l) => sum + l.taxable, 0)), tax,
      cgst: bill.intraState ? half : 0, sgst: bill.intraState ? round(tax - half) : 0, igst: bill.intraState ? 0 : tax,
      total: lines.reduce((sum, l) => sum + l.amount, 0) + shipping, partial,
    };
  }

  const api = {
    FLOW, CANCELLABLE, LOW_STOCK, COURIERS, RETURN_REASONS, TAX, SELLER, ROLES, FEES,
    can, setRole, setActive, setTwoStep, rename, invite, PERMISSION_LABELS, PERMISSIONS, defineRole, removeRole, payment, recordRemittance,
    createStore, nextStatus, advance, ship, cancel, approveReturn, rejectReturn, closeReturn, markUndelivered, receiveReturn, refundDue, amountToRefund, refund, netLines, returnedLines, isPartialReturn, creditNote,
    transfer, restock, lowStock, hsnFor, validIsbn, bookErrors, missingToPublish, invoice, WAREHOUSE_STATE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFAdmin = api;
})(typeof window !== 'undefined' ? window : globalThis);
