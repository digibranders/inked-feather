/* Mock backend for the storefront.
   Every function here has the shape of a real API call (async, JSON in, JSON out, errors with a code),
   so replacing this file with calls to the real server changes nothing else in the site.
   Data lives in localStorage under one key. The rules (validation, stock, who may see an order,
   who may review a book) are written as the server must enforce them. */
(function (root) {
  'use strict';
  const D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.IFData;

  const KEY = 'if-mock-db';
  const DEMO_OTP = '123456';
  const OTP_MINUTES = 5;
  const RESEND_SECONDS = 30;
  const MAX_TRIES = 5;
  const MOCK_SECRET = 'mock-gateway-secret';
  const SERVICE = { read: 40, write: 320 };
  const ORDER_FLOW = ['paid', 'packed', 'shipped', 'delivered'];
  const CANCELLABLE = ['pending_payment', 'confirmed', 'paid', 'packed'];

  class ApiError extends Error {
    constructor(code, message, status = 400, fields = {}) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
      this.fields = fields;
    }
  }

  /* ---- storage ---- */
  const memory = { value: null };
  const disk = () => {
    try { return root.localStorage || null; } catch { return null; }
  };
  const fresh = () => ({ seq: 10481, returnSeq: 20001, orders: [], reviews: [], returns: [], messages: [], blocked: [], searches: {}, profiles: {}, otp: null, session: { guestId: '', phone: '', email: '' } });

  function read() {
    const store = disk();
    let db = null;
    try { db = JSON.parse(store ? store.getItem(KEY) : memory.value); } catch { db = null; }
    db = { ...fresh(), ...(db || {}) };
    if (!db.session.guestId) db.session.guestId = `g-${Math.random().toString(36).slice(2, 10)}`;
    return db;
  }
  function write(db) {
    const text = JSON.stringify(db);
    const store = disk();
    if (store) store.setItem(KEY, text); else memory.value = text;
  }
  const reset = () => write(fresh());

  /* ---- plumbing ---- */
  let latency = { ...SERVICE };
  const setLatency = (next) => { latency = { ...latency, ...next }; };
  const pause = (kind) => new Promise((resolve) => { setTimeout(resolve, latency[kind] || 0); });
  /* Tests move the clock to check the return window; nothing else needs to. */
  let clock = null;
  const setClock = (fn) => { clock = fn; };
  const nowMs = () => (clock ? clock() : Date.now());
  const now = () => new Date(nowMs()).toISOString();
  const clone = (value) => JSON.parse(JSON.stringify(value));

  /* ---- validation ---- */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function normalisePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const local = digits.replace(/^(?:91|0)(?=\d{10}$)/, '');
    return /^[6-9]\d{9}$/.test(local) ? local : '';
  }
  const normaliseEmail = (value) => (EMAIL.test(String(value || '').trim()) ? String(value).trim().toLowerCase() : '');
  const requireText = (value, min, max = 300) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;

  const addressProblems = (address) => {
    const fields = {};
    if (!requireText(address.line1, 6, 120)) fields.address = 'Enter your house, street and area.';
    if (!requireText(address.city, 2, 60)) fields.city = 'Enter your city.';
    if (!D.isPincode(String(address.pincode || ''))) fields.pincode = 'Enter a 6-digit pincode.';
    return fields;
  };

  /* ---- pricing and delivery ---- */
  function delivery({ pincode, bookId, format, qty = 1 }) {
    if (!D.isPincode(String(pincode || ''))) throw new ApiError('bad_pincode', 'Enter a 6-digit pincode.', 400, { pincode: 'Enter a 6-digit pincode.' });
    const book = D.bookById(bookId);
    if (!book || !book.prices[format]) throw new ApiError('not_found', 'That edition does not exist.', 404);
    const result = D.route(book, format, pincode, qty);
    return { serviceable: result.digital || Boolean(result.warehouse), digital: result.digital, warehouseId: result.warehouse ? result.warehouse.id : null, days: result.days };
  }

  /* Authoritative price of a basket. The server, never the browser, decides what is owed. */
  function price({ lines, coupon = '', pincode = '' }) {
    if (!Array.isArray(lines) || !lines.length) throw new ApiError('empty_cart', 'Your cart is empty.');
    const clean = lines.map((l) => {
      const book = D.bookById(l.bookId);
      if (!book || !book.prices[l.format]) throw new ApiError('not_found', 'A book in your cart no longer exists.', 404);
      const elsewhere = D.outsideSale(book, l.format);
      if (elsewhere) throw new ApiError('sold_elsewhere', `${book.title} is sold on ${elsewhere.label} in this format. Remove it from your cart.`, 409);
      const qty = Math.max(1, Math.min(10, Math.floor(Number(l.qty) || 1)));
      return { bookId: book.id, format: l.format, qty: l.format === 'ebook' ? 1 : qty };
    });
    const code = String(coupon || '').trim().toUpperCase();
    const problem = code ? D.offerProblem(clean, code) : '';
    const offer = problem ? null : D.offerFor(code);
    const couponApplied = Boolean(offer);
    const priced = clean.map((l) => {
      const unit = D.bookById(l.bookId).prices[l.format];
      let warehouseId = null;
      let days = 0;
      let inStock = true;
      if (l.format !== 'ebook' && D.isPincode(pincode)) {
        const r = D.route(D.bookById(l.bookId), l.format, pincode, l.qty);
        warehouseId = r.warehouse ? r.warehouse.id : null;
        days = r.days;
        inStock = Boolean(r.warehouse);
      }
      return { ...l, unit, total: unit * l.qty, warehouseId, days, inStock };
    });
    const subtotal = D.subtotal(clean);
    const shipping = D.shippingFor(clean, couponApplied ? offer.code : '');
    const discount = couponApplied ? D.discountFor(clean, offer.code) : 0;
    return {
      lines: priced, subtotal, shipping, discount, total: subtotal + shipping - discount,
      coupon: { code: code && couponApplied ? offer.code : '', status: !code ? 'none' : couponApplied ? 'applied' : 'invalid', message: problem },
    };
  }

  /* ---- auth: a mobile number or an email address, plus a one-time code ---- */
  async function sendOtp(identifier) {
    await pause('write');
    const text = String(identifier || '').trim();
    const db = read();
    let who;
    if (text.includes('@')) {
      const email = normaliseEmail(text);
      if (!email) throw new ApiError('bad_email', 'Enter an email such as name@example.com.', 400, { email: 'Enter an email such as name@example.com.' });
      who = { email };
    } else {
      const local = normalisePhone(text);
      if (!local) throw new ApiError('bad_phone', 'Enter a 10-digit Indian mobile number.', 400, { phone: 'Enter a 10-digit Indian mobile number.' });
      who = { phone: local };
    }
    /* Asking again for the same number or email too quickly is refused, so codes cannot be spammed. */
    const last = db.otp;
    const sameTarget = last && (who.email ? last.email === who.email : last.phone === who.phone);
    const waited = last ? (nowMs() - last.sentAt) / 1000 : RESEND_SECONDS;
    if (sameTarget && waited < RESEND_SECONDS) {
      const retryIn = Math.ceil(RESEND_SECONDS - waited);
      const error = new ApiError('too_soon', `Please wait ${retryIn} seconds before asking for another code.`, 429);
      error.retryIn = retryIn;
      throw error;
    }
    db.otp = { ...who, code: DEMO_OTP, sentAt: nowMs(), expires: nowMs() + OTP_MINUTES * 60000, tries: 0 };
    write(db);
    /* demoCode exists only because this is a mock: a real server texts or emails the code and returns nothing. */
    return { sent: true, resendIn: RESEND_SECONDS, demoCode: DEMO_OTP };
  }

  async function verifyOtp({ phone, email, code }) {
    await pause('write');
    const db = read();
    const otp = db.otp;
    const local = email ? '' : normalisePhone(phone);
    const mail = email ? normaliseEmail(email) : '';
    if (!otp || (mail ? otp.email !== mail : otp.phone !== local)) throw new ApiError('no_code', 'Ask for a new code first.', 400);
    if (nowMs() > otp.expires) throw new ApiError('code_expired', 'That code has expired. Ask for a new one.', 400);
    if (otp.tries >= MAX_TRIES) throw new ApiError('too_many_tries', 'Too many wrong codes. Ask for a new one.', 429);
    if (String(code).trim() !== otp.code) {
      otp.tries += 1;
      write(db);
      const left = MAX_TRIES - otp.tries;
      const message = left > 0
        ? `That code is not right. Check the message and try again. ${left} ${left === 1 ? 'try' : 'tries'} left.`
        : 'That code is not right. You have used all your tries, so ask for a new code.';
      throw new ApiError('wrong_code', message, 400, { code: message });
    }
    db.otp = null;
    db.session.phone = local;
    db.session.email = mail;
    write(db);
    return mail ? { email: mail } : { phone: local };
  }

  async function me() {
    await pause('read');
    const { session } = read();
    return { phone: session.phone || null, email: session.email || null };
  }

  async function signOut() {
    await pause('read');
    const db = read();
    db.session.phone = '';
    db.session.email = '';
    write(db);
    return { phone: null, email: null };
  }

  /* ---- profile: contact details and saved addresses of the person signed in ----
     The number or email they verified is who they are, so it is never editable here. Anything else typed
     in is only contact detail: it gives no access to orders placed under it. */
  const MAX_ADDRESSES = 5;
  const blankProfile = () => ({ name: '', email: '', phone: '', addresses: [] });

  /* Reads the signed-in person's profile; `change` edits it, and the result is saved and returned. */
  async function withProfile(kind, change) {
    await pause(kind);
    const db = read();
    const { phone, email } = db.session;
    if (!phone && !email) throw new ApiError('auth_required', 'Sign in to see your profile.', 401);
    const identity = phone ? 'phone' : 'email';
    const key = `${identity}:${phone || email}`;
    const profile = { ...blankProfile(), ...db.profiles[key], ...(phone ? { phone } : { email }) };
    if (change) {
      change(profile, identity);
      db.profiles[key] = profile;
      write(db);
    }
    return { ...clone(profile), identity };
  }

  function setDetails(profile, identity, { name, email, phone }) {
    const fields = {};
    if (!requireText(name, 2, 80)) fields.name = 'Enter your name.';
    const mail = normaliseEmail(email);
    if (identity !== 'email' && String(email || '').trim() && !mail) fields.email = 'Enter an email such as name@example.com.';
    const mobile = normalisePhone(phone);
    if (identity !== 'phone' && String(phone || '').trim() && !mobile) fields.phone = 'Enter a 10-digit Indian mobile number.';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    profile.name = name.trim();
    if (identity !== 'email') profile.email = mail;
    if (identity !== 'phone') profile.phone = mobile;
  }

  /* A landmark and a state are kept when given. The real server asks for the state; here an older saved address may have none. */
  const whereabouts = (address) => Object.fromEntries(['landmark', 'state'].map((k) => [k, String(address[k] || '').trim()]).filter(([, v]) => v));
  const cleanAddress = (address) => ({
    line1: address.line1.trim(), line2: String(address.line2 || '').trim(), city: address.city.trim(), pincode: String(address.pincode), ...whereabouts(address),
  });
  const sameAddress = (a, b) => ['line1', 'line2', 'city', 'pincode'].every((k) => a[k].toLowerCase() === b[k].toLowerCase());
  const nextId = (addresses) => `a${addresses.reduce((top, a) => Math.max(top, Number(a.id.slice(1))), 0) + 1}`;

  /* Exactly one address is the default whenever there is at least one. */
  function keepOneDefault(addresses, preferred) {
    const chosen = addresses.find((a) => a.id === preferred) || addresses.find((a) => a.isDefault) || addresses[0];
    addresses.forEach((a) => { a.isDefault = a === chosen; });
  }

  function putAddress(profile, input = {}) {
    const fields = addressProblems(input);
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    const { id, isDefault } = input;
    const existing = id ? profile.addresses.find((a) => a.id === id) : null;
    if (id && !existing) throw new ApiError('not_found', 'That address is no longer saved.', 404);
    if (!existing && profile.addresses.length >= MAX_ADDRESSES) {
      throw new ApiError('too_many', `You can save up to ${MAX_ADDRESSES} addresses. Remove one first.`, 409);
    }
    const saved = existing || { id: nextId(profile.addresses), isDefault: false };
    ['landmark', 'state'].forEach((k) => delete saved[k]);
    Object.assign(saved, cleanAddress(input));
    if (!existing) profile.addresses.push(saved);
    keepOneDefault(profile.addresses, isDefault ? saved.id : null);
  }

  const getProfile = () => withProfile('read');
  const updateProfile = (details = {}) => withProfile('write', (profile, identity) => setDetails(profile, identity, details));
  const saveAddress = (address) => withProfile('write', (profile) => putAddress(profile, address));
  const removeAddress = (id) => withProfile('write', (profile) => {
    profile.addresses = profile.addresses.filter((a) => a.id !== id);
    keepOneDefault(profile.addresses);
  });
  /* After checkout, when the buyer asked for it: keep what they typed. A full address book is left as it is. */
  const rememberDetails = ({ address, ...details } = {}) => withProfile('write', (profile, identity) => {
    setDetails(profile, identity, details);
    if (!address || Object.keys(addressProblems(address)).length || profile.addresses.length >= MAX_ADDRESSES) return;
    const kept = cleanAddress(address);
    if (!profile.addresses.some((a) => sameAddress(a, kept))) putAddress(profile, kept);
  });

  /* ---- orders ---- */
  const publicOrder = (o) => clone(o);

  /* Copies for an order are set aside the moment it is placed, and put back if it is cancelled. */
  function moveStock(order, direction) {
    order.lines.filter((l) => l.format !== 'ebook' && l.warehouseId).forEach((l) => {
      const book = D.bookById(l.bookId);
      const at = D.WAREHOUSES.findIndex((w) => w.id === l.warehouseId);
      if (book && book.stock[l.format] && at >= 0) book.stock[l.format][at] = Math.max(0, book.stock[l.format][at] + direction * l.qty);
    });
    /* The admin and the store share these counts through the browser's storage. */
    if (root.IFPublish) root.IFPublish.saveStock(D);
  }

  /* A signed-in buyer owns every order placed with the mobile number or the email they verified. */
  const isMine = (order, session) => (Boolean(session.phone) && order.owner.phone === session.phone)
    || (Boolean(session.email) && order.owner.email === session.email);

  function ownsOrder(order, session) {
    return order.owner.guestId === session.guestId || isMine(order, session);
  }

  async function checkout(payload) {
    await pause('write');
    const { lines, coupon, contact = {}, address = {}, paymentMethod } = payload || {};
    const fields = {};
    if (!requireText(contact.name, 2, 80)) fields.name = 'Enter your name.';
    if (!EMAIL.test(String(contact.email || '').trim())) fields.email = 'Enter an email such as name@example.com.';
    const phone = normalisePhone(contact.phone);
    if (!phone) fields.phone = 'Enter a 10-digit Indian mobile number.';
    const physical = Array.isArray(lines) && lines.some((l) => l.format !== 'ebook');
    if (physical) Object.assign(fields, addressProblems(address));
    /* The publisher can stop orders from a number or an email in the admin. */
    const mail = normaliseEmail(contact.email);
    if ((read().blocked || []).some((b) => (b.phone && b.phone === phone) || (b.email && mail && b.email === mail))) {
      throw new ApiError('blocked', 'We are not able to take orders from this account. Please write to us from the Contact page.', 403);
    }
    const methods = physical ? ['UPI', 'Card', 'COD'] : ['UPI', 'Card'];
    if (!methods.includes(paymentMethod)) fields.payment = 'Choose a payment method.';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);

    const priced = price({ lines, coupon, pincode: physical ? address.pincode : '' });
    const short = priced.lines.find((l) => l.format !== 'ebook' && !l.inStock);
    if (short) throw new ApiError('out_of_stock', `${D.bookById(short.bookId).title} does not have enough stock. Lower its quantity.`, 409, { bookId: short.bookId });

    const db = read();
    const id = `IF-${db.seq}`;
    db.seq += 1;
    const cod = paymentMethod === 'COD';
    const order = {
      id,
      status: cod ? 'confirmed' : 'pending_payment',
      createdAt: now(),
      lines: priced.lines,
      subtotal: priced.subtotal, shipping: priced.shipping, discount: priced.discount, total: priced.total,
      coupon: priced.coupon.code,
      contact: { name: contact.name.trim(), email: contact.email.trim(), phone },
      address: physical ? { line1: address.line1.trim(), line2: (address.line2 || '').trim(), city: address.city.trim(), pincode: address.pincode, ...whereabouts(address) } : null,
      payment: { method: paymentMethod, status: cod ? 'cash_on_delivery' : 'pending', gatewayOrderId: cod ? null : `gw_${id}` },
      /* Signed in, the order belongs to that account, even if another number or email is given for delivery. */
      owner: { guestId: db.session.guestId, phone: db.session.phone || phone, email: db.session.email || normaliseEmail(contact.email) },
      events: [{ status: cod ? 'confirmed' : 'pending_payment', at: now() }],
    };
    moveStock(order, -1);
    order.reserved = true;
    db.orders.unshift(order);
    write(db);
    return {
      orderId: id, status: order.status, total: order.total,
      payment: cod ? null : { gatewayOrderId: order.payment.gatewayOrderId, amount: order.total, method: paymentMethod },
    };
  }

  const sign = (orderId, paymentId) => `${MOCK_SECRET}:${orderId}:${paymentId}`;

  /* Stands in for the payment gateway's popup. Real life: the gateway collects the details and returns these three values. */
  async function gatewayCharge({ orderId, outcome = 'success' }) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) throw new ApiError('not_found', 'Order not found.', 404);
    if (outcome !== 'success') throw new ApiError('payment_failed', 'The payment did not go through. You have not been charged.', 402);
    const gatewayPaymentId = `pay_${Math.random().toString(36).slice(2, 12)}`;
    return { orderId, gatewayPaymentId, signature: sign(orderId, gatewayPaymentId) };
  }

  async function verifyPayment({ orderId, gatewayPaymentId, signature }) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === orderId);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'Order not found.', 404);
    if (signature !== sign(orderId, gatewayPaymentId)) throw new ApiError('bad_signature', 'We could not confirm that payment.', 400);
    if (order.status === 'pending_payment') {
      order.status = 'paid';
      order.payment = { ...order.payment, status: 'paid', gatewayPaymentId };
      order.events.push({ status: 'paid', at: now() });
      write(db);
    }
    return publicOrder(order);
  }

  async function getOrder(id) {
    await pause('read');
    const db = read();
    const order = db.orders.find((o) => o.id === id);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that order.', 404);
    return publicOrder(order);
  }

  async function listOrders() {
    await pause('read');
    const { session, orders } = read();
    if (!session.phone && !session.email) throw new ApiError('auth_required', 'Sign in to see your orders.', 401);
    return orders.filter((o) => isMine(o, session)).map(publicOrder);
  }

  const CANCEL_REASONS = {
    delayed: 'Delivery is taking too long', wrong_format: 'Wrong book or format ordered', duplicate: 'Duplicate order',
    not_needed: 'Book not required anymore', payment: 'Cash or payment issue', mistake: 'Ordered by mistake',
    address: 'Want to change the delivery address',
  };

  /* The store always sends a reason; it stays optional here so older callers can still cancel. */
  async function cancelOrder(id, { reason = '', note = '' } = {}) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === id);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that order.', 404);
    if (!CANCELLABLE.includes(order.status)) throw new ApiError('not_cancellable', 'This order has already left the warehouse.', 409);
    const text = String(note || '').trim();
    const fields = {};
    if (reason && !Object.hasOwn(CANCEL_REASONS, reason)) fields.reason = 'Choose a reason.';
    if (text.length > 300) fields.note = 'Keep this under 300 characters.';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    if (reason) order.cancellation = { reason, reasonLabel: CANCEL_REASONS[reason], note: text };
    order.status = 'cancelled';
    order.events.push({ status: 'cancelled', at: now() });
    /* Cash on delivery and unpaid orders have taken no money, so only an online payment that went through is owed back. */
    if (order.payment.method !== 'COD' && order.payment.status === 'paid') order.refundOwed = order.total;
    if (order.reserved) { moveStock(order, 1); order.reserved = false; }
    write(db);
    return publicOrder(order);
  }

  /* Demo only: stands in for the warehouse and courier moving an order along. */
  async function advanceOrder(id) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === id);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that order.', 404);
    const from = order.status === 'confirmed' ? 'paid' : order.status;
    const at = ORDER_FLOW.indexOf(from);
    if (at < 0 || at === ORDER_FLOW.length - 1) throw new ApiError('not_advanceable', 'This order cannot move on.', 409);
    order.status = ORDER_FLOW[at + 1];
    if (order.status === 'delivered' && order.payment.status === 'cash_on_delivery') order.payment.status = 'paid';
    order.events.push({ status: order.status, at: now() });
    write(db);
    return publicOrder(order);
  }

  /* ---- returns: a delivered printed book can come back within a week ----
     The seven days is a placeholder until the client confirms their policy. */
  const RETURN_DAYS = 7;
  const RETURN_REASONS = {
    damaged: 'It arrived damaged', wrong_book: 'Wrong book sent', not_as_described: 'Not as described',
    changed_mind: 'I changed my mind', other: 'Something else',
  };
  const RETURN_FLOW = ['requested', 'approved', 'received', 'refunded'];
  const RETURN_MESSAGES = {
    digital: 'E-books cannot be returned.',
    not_delivered: 'You can return a book once it has been delivered.',
    window_closed: `The ${RETURN_DAYS}-day return window for this order has closed.`,
    already_requested: 'A return has already been requested for this book.',
  };

  /* Where the money goes for a book paid for in cash. The real server has the same rules in web/lib/server/refund-to.ts. */
  function readRefundTo(input) {
    const given = Object(input);
    const packed = (value) => String(value || '').replace(/\s/g, '');
    const fields = {};
    if (given.kind === 'bank') {
      const name = String(given.name || '').trim().replace(/\s+/g, ' ');
      const account = packed(given.account).replace(/-/g, '');
      const ifsc = packed(given.ifsc).toUpperCase();
      if (name.length < 2 || name.length > 80) fields.accountName = 'Enter the name on the account.';
      if (!/^\d{9,18}$/.test(account)) fields.account = 'Enter the account number: 9 to 18 digits.';
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) fields.ifsc = 'Enter the IFSC code, like HDFC0001234.';
      return { where: `bank account ending ${account.slice(-4)}`, fields };
    }
    const upi = packed(given.upi).toLowerCase();
    if (!/^[a-z0-9._-]{2,100}@[a-z][a-z0-9]{1,63}$/.test(upi)) fields.upi = 'Enter your UPI ID, like name@okaxis.';
    return { where: `UPI ID ${upi.slice(0, 2)}***${upi.slice(upi.indexOf('@'))}`, fields };
  }

  const deliveredAt = (order) => (order.events.slice().reverse().find((e) => e.status === 'delivered') || {}).at;

  function returnState(db, order, line) {
    if (line.format === 'ebook') return { state: 'digital' };
    if (order.status !== 'delivered') return { state: 'not_delivered' };
    if (db.returns.some((r) => r.orderId === order.id && r.bookId === line.bookId && r.format === line.format)) return { state: 'already_requested' };
    const left = Math.ceil((Date.parse(deliveredAt(order)) + RETURN_DAYS * 86400000 - nowMs()) / 86400000);
    return left > 0 ? { state: 'eligible', daysLeft: Math.min(left, RETURN_DAYS) } : { state: 'window_closed' };
  }

  const ownedOrders = (db) => db.orders.filter((o) => ownsOrder(o, db.session));

  async function returnOverview() {
    await pause('read');
    const db = read();
    const orders = ownedOrders(db);
    const ids = new Set(orders.map((o) => o.id));
    const eligible = orders.flatMap((o) => o.lines.map((line) => ({ order: o, line, gate: returnState(db, o, line) }))
      .filter((x) => x.gate.state === 'eligible')
      .map((x) => ({ orderId: x.order.id, bookId: x.line.bookId, format: x.line.format, qty: x.line.qty, daysLeft: x.gate.daysLeft })));
    return { eligible, requests: clone(db.returns.filter((r) => ids.has(r.orderId))) };
  }

  async function requestReturn({ orderId, bookId, reason, note = '', refundTo } = {}) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === orderId);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that order.', 404);
    const line = order.lines.find((l) => l.bookId === bookId);
    if (!line) throw new ApiError('not_found', 'That book is not in this order.', 404);
    const gate = returnState(db, order, line);
    if (gate.state !== 'eligible') throw new ApiError('not_returnable', RETURN_MESSAGES[gate.state], 409);
    const fields = {};
    if (!RETURN_REASONS[reason]) fields.reason = 'Choose a reason.';
    const text = String(note || '').trim();
    if (text.length > 300) fields.note = 'Keep this under 300 characters.';
    else if (reason === 'other' && text.length < 5) fields.note = 'Tell us a little more.';
    const cash = order.payment.method === 'COD' ? readRefundTo(refundTo) : { where: '', fields: {} };
    Object.assign(fields, cash.fields);
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    const request = {
      id: `RT-${db.returnSeq}`, orderId, bookId, format: line.format, qty: line.qty, reason, reasonLabel: RETURN_REASONS[reason], note: text, status: 'requested', createdAt: now(),
      refund: { amount: line.total, to: order.payment.method === 'COD' ? 'upi_or_bank' : 'original', where: cash.where },
      events: [{ status: 'requested', at: now() }],
    };
    db.returnSeq += 1;
    db.returns.unshift(request);
    write(db);
    return clone(request);
  }

  /* Demo only: stands in for the shop approving, receiving and refunding the return. */
  async function advanceReturn(id) {
    await pause('write');
    const db = read();
    const request = db.returns.find((r) => r.id === id);
    const order = request && db.orders.find((o) => o.id === request.orderId);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that return.', 404);
    const at = RETURN_FLOW.indexOf(request.status);
    if (at === RETURN_FLOW.length - 1) throw new ApiError('not_advanceable', 'This return is already complete.', 409);
    request.status = RETURN_FLOW[at + 1];
    request.events.push({ status: request.status, at: now() });
    write(db);
    return clone(request);
  }

  /* ---- library: the e-books a signed-in customer has paid for ---- */
  const LIBRARY_STATUSES = ['paid', 'packed', 'shipped', 'delivered'];
  /* EPUB is the format most e-book stores sell. The client confirms what files they will supply, and whether they are DRM-protected. */
  const EBOOK_FORMATS = ['EPUB', 'PDF'];

  function libraryItems(db) {
    if (!db.session.phone && !db.session.email) throw new ApiError('auth_required', 'Sign in to see your library.', 401);
    const seen = new Set();
    return db.orders
      .filter((o) => isMine(o, db.session) && LIBRARY_STATUSES.includes(o.status))
      .flatMap((o) => o.lines.filter((l) => l.format === 'ebook').map((l) => ({ bookId: l.bookId, orderId: o.id, boughtAt: o.createdAt, formats: root.IFPublish ? root.IFPublish.ebookKinds(l.bookId) : EBOOK_FORMATS })))
      .filter((item) => !seen.has(item.bookId) && seen.add(item.bookId));
  }

  async function listLibrary() {
    await pause('read');
    return clone(libraryItems(read()));
  }

  /* A stand-in file. The real e-book files come from the client; the ownership check is the real rule. */
  async function downloadEbook(bookId) {
    await pause('write');
    const items = libraryItems(read());
    const book = D.bookById(bookId);
    if (!book || !items.some((i) => i.bookId === bookId)) throw new ApiError('not_owned', 'You have not bought this e-book.', 403);
    /* The file the publisher uploaded in the admin, when there is one. */
    const real = root.IFPublish && root.IFPublish.ebookFile(bookId);
    if (real) {
      /* Named after the book, with the file's own ending, whatever the publisher called the file. */
      const filename = `${book.title.replace(/[^\p{L}\p{N} ’'-]+/gu, '').trim() || bookId}${/\.pdf$/i.test(real.name) ? '.pdf' : '.epub'}`;
      return real.url ? { filename, mime: real.mime, url: real.url } : { filename, mime: real.mime, dataUrl: real.data };
    }
    return {
      filename: `${bookId}-demo.txt`, mime: 'text/plain',
      content: `${book.title}\nby ${book.author}\n\nThis is a demo copy. The real e-book file will be supplied by the publisher.\n`,
    };
  }

  /* ---- reviews: only people who bought the book may rate it ---- */
  const REVIEW_STATES = {
    signed_out: 'Bought this book? Sign in to review it.',
    not_purchased: 'Only customers who have bought this book can rate and review it.',
    awaiting_delivery: 'You can review this book once your order has been delivered.',
    already_reviewed: 'You have already reviewed this book. Thank you.',
    eligible: 'You bought this book. Tell other readers what you thought.',
  };

  /* An order counts once it has reached the buyer: delivered, or (for an e-book) paid. */
  const lineReached = (order, line) => (line.format === 'ebook' ? ['paid', 'packed', 'shipped', 'delivered'].includes(order.status) : order.status === 'delivered');

  function eligibilityFor(db, bookId) {
    const { phone, email } = db.session;
    if (!phone && !email) return { state: 'signed_out', message: REVIEW_STATES.signed_out };
    if (db.reviews.some((r) => r.bookId === bookId && ((phone && r.phone === phone) || (email && r.email === email)))) return { state: 'already_reviewed', message: REVIEW_STATES.already_reviewed };
    const mine = db.orders.filter((o) => isMine(o, db.session) && o.status !== 'cancelled' && o.status !== 'pending_payment' && o.lines.some((l) => l.bookId === bookId));
    if (!mine.length) return { state: 'not_purchased', message: REVIEW_STATES.not_purchased };
    const reached = mine.some((o) => o.lines.some((l) => l.bookId === bookId && lineReached(o, l)));
    return reached ? { state: 'eligible', message: REVIEW_STATES.eligible } : { state: 'awaiting_delivery', message: REVIEW_STATES.awaiting_delivery };
  }

  const dateLabel = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  async function listReviews(bookId) {
    await pause('read');
    const book = D.bookById(bookId);
    if (!book) throw new ApiError('not_found', 'Book not found.', 404);
    const seed = D.reviewData(book);
    const mine = read().reviews.filter((r) => r.bookId === bookId && !r.hidden);
    const distribution = seed.distribution.map((d) => ({ ...d, count: d.count + mine.filter((r) => r.rating === d.rating).length }));
    const ratingCount = seed.ratingCount + mine.length;
    const average = ratingCount ? Number((distribution.reduce((s, d) => s + d.rating * d.count, 0) / ratingCount).toFixed(1)) : 0;
    const added = mine.map((r) => ({
      rating: r.rating, title: r.title, text: r.text, reviewer: r.reviewer, date: r.createdAt.slice(0, 10), dateLabel: dateLabel(r.createdAt), helpful: 0, verified: true,
    }));
    const reviews = [...added, ...seed.reviews.map((r) => ({ ...r, verified: false }))];
    return { average, ratingCount, reviewCount: reviews.length, distribution, isDemo: seed.isDemo, reviews };
  }

  async function reviewEligibility(bookId) {
    await pause('read');
    return eligibilityFor(read(), bookId);
  }

  async function createReview({ bookId, rating, title, text }) {
    await pause('write');
    const db = read();
    if (!D.bookById(bookId)) throw new ApiError('not_found', 'Book not found.', 404);
    const gate = eligibilityFor(db, bookId);
    if (gate.state === 'signed_out') throw new ApiError('auth_required', gate.message, 401);
    if (gate.state !== 'eligible') throw new ApiError('not_eligible', gate.message, 403);
    const fields = {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fields.rating = 'Choose 1 to 5 stars.';
    if (!requireText(title, 3, 80)) fields.title = 'Add a short headline (3 to 80 characters).';
    if (!requireText(text, 10, 1000)) fields.text = 'Write at least a sentence (10 to 1000 characters).';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check your review.', 422, fields);
    const buyer = db.orders.find((o) => isMine(o, db.session));
    const [first = 'Reader', last = ''] = (buyer ? buyer.contact.name : 'Reader').split(/\s+/);
    const review = {
      id: `RV-${nowMs()}-${db.reviews.length + 1}`, bookId, rating, title: title.trim(), text: text.trim(), phone: db.session.phone, email: db.session.email,
      reviewer: `${first} ${last ? `${last[0]}.` : ''}`.trim(), createdAt: now(),
    };
    db.reviews.unshift(review);
    write(db);
    return { ...review, phone: undefined, email: undefined, verified: true };
  }

  /* ---- what people search for, so the publisher can see what readers want ---- */
  const MAX_TERMS = 300;
  async function recordSearch(term, results) {
    const text = String(term || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);
    if (!text) return;
    const db = read();
    db.searches = db.searches || {};
    const entry = db.searches[text] || { term: text, count: 0, found: 0, last: '' };
    entry.count += 1;
    entry.found = Math.max(0, Number(results) || 0);
    entry.last = now();
    db.searches[text] = entry;
    const keys = Object.keys(db.searches);
    if (keys.length > MAX_TERMS) keys.sort((a, b) => db.searches[a].last.localeCompare(db.searches[b].last)).slice(0, keys.length - MAX_TERMS).forEach((k) => { delete db.searches[k]; });
    write(db);
  }

  /* ---- contact form: messages land in the admin's inbox ---- */
  const MESSAGE_TOPICS = ['Order or delivery', 'Returns and refunds', 'Books and authors', 'Trade and bulk orders', 'Something else'];

  async function sendMessage({ name, email, topic, text } = {}) {
    await pause('write');
    const fields = {};
    if (!requireText(name, 2, 80)) fields.name = 'Enter your name.';
    if (!EMAIL.test(String(email || '').trim())) fields.email = 'Enter an email such as name@example.com.';
    if (!MESSAGE_TOPICS.includes(topic)) fields.topic = 'Choose what it is about.';
    if (!requireText(text, 10, 1000)) fields.text = 'Write at least a sentence (10 to 1000 characters).';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    const db = read();
    db.messages = db.messages || [];
    const message = { id: `MSG-${db.messages.length + 301}`, name: name.trim(), email: email.trim(), topic, text: text.trim(), createdAt: now(), status: 'new' };
    db.messages.unshift(message);
    write(db);
    return { id: message.id };
  }

  /* ---- site feedback: the tab on the side of every page ---- */
  const FEEDBACK_TOPICS = ['Finding books', 'Cart and checkout', 'Delivery', 'Reading and e-books', 'Something else'];

  async function sendFeedback({ rating, topic, text, email, page } = {}) {
    await pause('write');
    const fields = {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fields.rating = 'Choose how it was, from 1 to 5.';
    if (!FEEDBACK_TOPICS.includes(topic)) fields.topic = 'Choose what it is about.';
    if (String(text || '').length > 1000) fields.text = 'Keep it under 1000 characters.';
    if (String(email || '').trim() && !EMAIL.test(String(email).trim())) fields.email = 'Enter an email such as name@example.com, or leave it empty.';
    if (Object.keys(fields).length) throw new ApiError('invalid', 'Please check the highlighted details.', 422, fields);
    const db = read();
    db.feedback = db.feedback || [];
    const entry = { id: `FB-${db.feedback.length + 101}`, rating, topic, text: String(text || '').trim(), email: String(email || '').trim(), page: String(page || '').slice(0, 120), createdAt: now() };
    db.feedback.unshift(entry);
    write(db);
    return { id: entry.id };
  }

  /* ---- "email me when it is back", for a sold-out edition ---- */
  async function askWhenBack({ bookId, format, email } = {}) {
    await pause('write');
    const book = D.bookById(bookId);
    if (!book || format === 'ebook' || !book.prices[format]) throw new ApiError('not_found', 'That edition does not exist.', 404);
    const to = normaliseEmail(email);
    if (!to) throw new ApiError('invalid', 'Please check the highlighted details.', 422, { email: 'Enter an email such as name@example.com.' });
    if (D.totalStock(book, format) > 0) throw new ApiError('in_stock', 'Good news: this book is back in stock. Reload the page to buy it.', 409);
    const db = read();
    db.stockAlerts = db.stockAlerts || [];
    if (!db.stockAlerts.some((a) => a.bookId === bookId && a.format === format && a.email === to)) db.stockAlerts.push({ bookId, format, email: to, createdAt: now() });
    write(db);
    return { saved: true };
  }

  async function joinNewsletter(email) {
    await pause('write');
    if (!normaliseEmail(email)) throw new ApiError('invalid', 'Please check the highlighted details.', 422, { email: 'Enter an email such as name@example.com.' });
    return { sent: true };
  }

  const api = {
    ApiError, DEMO_OTP, RESEND_SECONDS, RETURN_DAYS, RETURN_REASONS, CANCEL_REASONS, setLatency, setClock, reset,
    /* Test helper: behaves like clearing cookies, so the next caller is a different browser. */
    forgetSession: () => { const db = read(); db.session = { guestId: `g-${Math.random().toString(36).slice(2, 10)}`, phone: '', email: '' }; write(db); },
    delivery: async (query) => { await pause('read'); return delivery(query); },
    price: async (payload) => { await pause('read'); return price(payload); },
    auth: { sendOtp, verify: verifyOtp, me, signOut },
    checkout,
    profile: { get: getProfile, update: updateProfile, saveAddress, removeAddress, remember: rememberDetails },
    payments: { gatewayCharge, verify: verifyPayment },
    orders: { get: getOrder, list: listOrders, cancel: cancelOrder, advance: advanceOrder },
    reviews: { list: listReviews, eligibility: reviewEligibility, create: createReview },
    returns: { overview: returnOverview, request: requestReturn, advance: advanceReturn },
    library: { list: listLibrary, download: downloadEbook },
    contact: { send: sendMessage, topics: MESSAGE_TOPICS },
    searches: { record: recordSearch },
    stockAlerts: { ask: askWhenBack },
    newsletter: { join: joinNewsletter },
    /* Reads and writes the whole mock database. For tests and for the admin preview, never for the store's screens. */
    dev: { read, write },
    feedback: { send: sendFeedback, topics: FEEDBACK_TOPICS },
    normalisePhone,
    normaliseEmail,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFApi = api;
})(typeof window !== 'undefined' ? window : globalThis);
