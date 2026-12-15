/* The link between the store and the admin. Both read and write the same browser storage (the store's mock database),
   which stands in for the real backend. Nothing here is shared with other people or other browsers. */
(function (root) {
  'use strict';

  /* The first two digits of an Indian pincode name its postal circle. Approximate: confirm before real invoices go out. */
  const STATE_BY_PREFIX = [
    [[11], 'Delhi'], [[12, 13], 'Haryana'], [[14, 15], 'Punjab'], [[16], 'Chandigarh'], [[17], 'Himachal Pradesh'], [[18, 19], 'Jammu and Kashmir'],
    [[20, 21, 22, 23, 25, 26, 27, 28], 'Uttar Pradesh'], [[24, 26], 'Uttarakhand'], [[30, 31, 32, 33, 34], 'Rajasthan'], [[36, 37, 38, 39], 'Gujarat'],
    [[40, 41, 42, 43, 44], 'Maharashtra'], [[45, 46, 47, 48], 'Madhya Pradesh'], [[49], 'Chhattisgarh'], [[50], 'Telangana'], [[51, 52, 53], 'Andhra Pradesh'],
    [[56, 57, 58, 59], 'Karnataka'], [[60, 61, 62, 63, 64], 'Tamil Nadu'], [[67, 68, 69], 'Kerala'], [[70, 71, 72, 73, 74], 'West Bengal'],
    [[75, 76, 77], 'Odisha'], [[78], 'Assam'], [[79], 'Arunachal Pradesh'], [[80, 81, 82, 83, 84, 85], 'Bihar'],
  ];
  const stateOf = (pincode) => {
    const prefix = Number(String(pincode).slice(0, 2));
    const found = STATE_BY_PREFIX.find(([prefixes]) => prefixes.includes(prefix));
    return found ? found[1] : 'Other';
  };

  const RETURN_IN = { requested: 'return_requested', approved: 'return_approved', received: 'return_received', refunded: 'refunded', rejected: 'delivered', closed: 'delivered' };
  const RETURN_OUT = { return_requested: 'requested', return_approved: 'approved', return_received: 'received' };
  const PAYMENT_IN = { COD: 'Cash on delivery' };
  const idOfReview = (r) => r.id || `RV-${r.createdAt}-${r.bookId}`;
  const stamp = () => new Date().toISOString();

  /* The books a customer has asked to send back, with where each came from. */
  const returnLines = (order, mine) => mine.map((r) => {
    const from = order.lines.find((l) => l.bookId === r.bookId && l.format === r.format) || {};
    return { bookId: r.bookId, format: r.format, qty: r.qty, warehouseId: from.warehouseId || null };
  });

  /* One store order as the admin shows it. The store's own record is the source; this is a projection of it. */
  function fromStoreOrder(o, returns = []) {
    const mine = returns.filter((r) => r.orderId === o.id);
    const ret = mine[0];
    let status = o.status === 'confirmed' ? 'paid' : o.status;
    if (ret) status = RETURN_IN[ret.status] || status;
    if (o.rto) status = 'rto';
    if (o.status === 'cancelled' && o.voided) status = 'refunded';
    const first = o.lines.find((l) => l.warehouseId);
    const address = o.address || {};
    return {
      id: o.id, source: 'store', reserved: Boolean(o.reserved), placed: o.createdAt, coupon: o.coupon || '',
      customer: o.contact.name, email: o.contact.email, phone: o.contact.phone,
      city: address.city || 'Download only', pincode: address.pincode || '', state: address.pincode ? stateOf(address.pincode) : '',
      street: [address.line1, address.line2].filter(Boolean).join(', '),
      lines: o.lines.map((l) => ({ bookId: l.bookId, format: l.format, qty: l.qty, unit: l.unit, warehouseId: l.warehouseId || null })),
      subtotal: o.subtotal, discount: o.discount, shipping: o.shipping, total: o.total,
      payment: PAYMENT_IN[o.payment.method] || o.payment.method, warehouse: first ? first.warehouseId : null,
      status, events: [], shipment: o.shipment || null,
      return: ret ? { reason: ret.reasonLabel, note: ret.note, lines: returnLines(o, mine), ...(ret.status === 'rejected' ? { rejected: ret.rejectedReason || 'Not accepted' } : {}) } : null,
      partialReturn: Boolean(ret) && o.lines.some((l) => l.format !== 'ebook' && !mine.some((r) => r.bookId === l.bookId && r.format === l.format)),
      undelivered: Boolean(o.undelivered), remittance: o.remittance || undefined,
      refunded: o.refunded, voided: o.voided || undefined, refundOwed: o.refundOwed || undefined,
    };
  }

  /* Replaces the store's orders in `list`, in place, with what the store holds now. Sample orders stay where they are. */
  function syncIn(list, db) {
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].source === 'store') list.splice(i, 1);
    const fresh = [...(db.orders || [])]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((o) => fromStoreOrder(o, db.returns || []));
    list.unshift(...fresh);
    return fresh;
  }

  /* What staff did in the admin, written into the store's record. Returns whether anything changed. */
  function writeBack(db, orders) {
    const before = JSON.stringify([db.orders, db.returns]);
    orders.filter((o) => o.source === 'store').forEach((o) => {
      const record = (db.orders || []).find((x) => x.id === o.id);
      if (!record) return;
      const rets = (db.returns || []).filter((r) => r.orderId === o.id);
      const note = (target, status) => {
        if (target.status === status) return;
        target.status = status;
        target.events.push({ status, at: stamp() });
      };
      /* Every return on the order moves together, but only forwards: one already refunded is left alone. */
      const FLOW = ['requested', 'approved', 'received', 'refunded'];
      const forward = (status) => rets.filter((r) => FLOW.indexOf(r.status) >= 0 && FLOW.indexOf(r.status) < FLOW.indexOf(status)).forEach((r) => note(r, status));
      if (o.status in RETURN_OUT && rets.length) {
        forward(RETURN_OUT[o.status]);
      } else if (o.status === 'refunded' && !o.voided && rets.length) {
        forward('refunded');
      } else if (o.status === 'delivered' && rets.some((r) => ['requested', 'approved'].includes(r.status))) {
        if (o.return && o.return.rejected) rets.forEach((r) => { r.rejectedReason = o.return.rejected; });
        rets.filter((r) => ['requested', 'approved'].includes(r.status)).forEach((r) => note(r, o.return && o.return.rejected ? 'rejected' : 'closed'));
      } else if (o.status === 'refunded' && o.voided) {
        note(record, 'cancelled');
      } else if (o.status === 'rto') {
        note(record, 'shipped');
      } else if (!(o.status in RETURN_OUT) && o.status !== 'refunded' && !(record.status === 'confirmed' && o.status === 'paid')) {
        note(record, o.status);
      }
      Object.assign(record, {
        shipment: o.shipment || undefined, remittance: o.remittance || undefined, rto: o.status === 'rto' || undefined,
        undelivered: o.undelivered || undefined, refunded: o.refunded, voided: o.voided, refundOwed: o.refundOwed, reserved: o.reserved,
      });
    });
    return JSON.stringify([db.orders, db.returns]) !== before;
  }

  /* ---- notices to customers ---- */
  const OUTBOX_LIMIT = 300;
  const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
  const TEMPLATES = {
    packed: (o) => `Your order ${o.id} has been packed and will be handed to the courier soon.`,
    shipped: (o) => `Your order ${o.id} has shipped${o.shipment ? ` with ${o.shipment.courier}. Tracking number: ${o.shipment.tracking}` : ''}.`,
    delivered: (o) => `Your order ${o.id} has been delivered. We hope you enjoy your books.`,
    cancelled: (o) => `Your order ${o.id} has been cancelled${o.refundOwed ? `. ${rupees(o.refundOwed)} will go back to your original payment.` : '.'}`,
    return_approved: (o) => `Your return for order ${o.id} is approved. Please send the parcel back.`,
    return_received: (o) => `We have your returned parcel for order ${o.id}. Your refund is being prepared.`,
    refunded: (o) => `Your refund${o.refunded ? ` of ${rupees(o.refunded)}` : ''} for order ${o.id} has been issued.`,
    rto: (o) => `Delivery of order ${o.id} did not succeed and the parcel is coming back to us.`,
  };

  /* A notice for every order whose status has just moved on. Call this before writing the change back. */
  function notify(db, orders) {
    db.outbox = db.outbox || [];
    let sent = 0;
    orders.filter((o) => o.source === 'store').forEach((o) => {
      const record = (db.orders || []).find((x) => x.id === o.id);
      if (!record || !TEMPLATES[o.status]) return;
      if (fromStoreOrder(record, db.returns || []).status === o.status) return;
      db.outbox.unshift({
        id: `N-${Date.now()}-${db.outbox.length}`, at: stamp(), orderId: o.id, to: record.contact.email, phone: record.contact.phone,
        channel: 'Email and SMS', template: o.status, text: TEMPLATES[o.status](o),
      });
      sent += 1;
    });
    db.outbox.length = Math.min(db.outbox.length, OUTBOX_LIMIT);
    return sent;
  }

  /* ---- reviews ---- */
  function reviewsFrom(db, now = new Date()) {
    return (db.reviews || []).map((r) => ({
      id: idOfReview(r), bookId: r.bookId, rating: r.rating, text: r.text || r.title || '', reviewer: r.reviewer,
      hoursAgo: Math.max(0, Math.round((now - new Date(r.createdAt)) / 3600000)), state: r.hidden ? 'hidden' : 'approved', source: 'store',
    })).reverse();
  }

  function moderate(db, id, state) {
    const review = (db.reviews || []).find((r) => idOfReview(r) === id);
    if (!review) throw new RangeError('That review is no longer there');
    review.hidden = state === 'hidden';
  }

  /* ---- blocking a customer ---- */
  const cleanPhone = (v) => String(v || '').replace(/\D/g, '').slice(-10);
  const cleanMail = (v) => String(v || '').trim().toLowerCase();

  function block(db, { phone, email, reason }) {
    const entry = { id: `B-${Date.now()}-${(db.blocked || []).length}`, phone: cleanPhone(phone), email: cleanMail(email), reason: String(reason || '').trim(), at: stamp() };
    if (!entry.phone && !entry.email) throw new RangeError('A block needs a phone number or an email');
    if (entry.reason.length < 3 || entry.reason.length > 200) throw new RangeError('Write a short reason, up to 200 characters');
    db.blocked = db.blocked || [];
    if (isBlocked(db, entry)) throw new RangeError('This customer is already blocked');
    db.blocked.unshift(entry);
    return entry;
  }

  const isBlocked = (db, { phone, email }) => (db.blocked || []).some((b) => (b.phone && b.phone === cleanPhone(phone)) || (b.email && cleanMail(email) && b.email === cleanMail(email)));
  const unblock = (db, id) => { db.blocked = (db.blocked || []).filter((b) => b.id !== id); };

  /* ---- what readers search for ---- */
  const searchTerms = (db, { empty = false } = {}) => Object.values(db.searches || {})
    .filter((t) => !empty || t.found === 0)
    .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));

  /* ---- messages sent from the store's contact form ---- */
  const messagesFrom = (db) => [...(db.messages || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  function answer(db, id, reply) {
    const message = (db.messages || []).find((m) => m.id === id);
    if (!message) throw new RangeError('That message is no longer there');
    const text = String(reply || '').trim();
    if (!text) throw new RangeError('Write a reply first');
    if (text.length > 1000) throw new RangeError('Keep the reply under 1,000 characters');
    message.status = 'answered';
    message.reply = text;
    message.repliedAt = stamp();
    db.outbox = db.outbox || [];
    db.outbox.unshift({ id: `N-${Date.now()}-${db.outbox.length}`, at: message.repliedAt, orderId: '', to: message.email, phone: '', channel: 'Email', template: 'reply', text: `Reply to your message: ${text}` });
    db.outbox.length = Math.min(db.outbox.length, OUTBOX_LIMIT);
    return message;
  }

  /* ---- browser storage ---- */
  const KEY = 'if-mock-db';
  const disk = () => { try { return root.localStorage || null; } catch { return null; } };
  function load() {
    try { return { orders: [], returns: [], reviews: [], messages: [], outbox: [], blocked: [], searches: {}, ...(JSON.parse(disk().getItem(KEY)) || {}) }; } catch { return { orders: [], returns: [], reviews: [], messages: [] }; }
  }
  function save(db) {
    try { disk().setItem(KEY, JSON.stringify(db)); return true; } catch { return false; }
  }

  const api = { stateOf, fromStoreOrder, syncIn, writeBack, notify, block, unblock, isBlocked, searchTerms, reviewsFrom, moderate, messagesFrom, answer, load, save, KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFBridge = api;
})(typeof window !== 'undefined' ? window : globalThis);
