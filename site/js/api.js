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
  const fresh = () => ({ seq: 10481, orders: [], reviews: [], profiles: {}, otp: null, session: { guestId: '', phone: '', email: '' } });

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
  const now = () => new Date().toISOString();
  const clone = (value) => JSON.parse(JSON.stringify(value));

  /* ---- validation ---- */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function normalisePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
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
      const qty = Math.max(1, Math.min(10, Math.floor(Number(l.qty) || 1)));
      return { bookId: book.id, format: l.format, qty: l.format === 'ebook' ? 1 : qty };
    });
    const code = String(coupon || '').trim().toUpperCase();
    const couponApplied = code === D.OFFER.code;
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
    const shipping = D.shippingFor(clean);
    const discount = couponApplied ? D.discountFor(clean, D.OFFER.code) : 0;
    return {
      lines: priced, subtotal, shipping, discount, total: subtotal + shipping - discount,
      coupon: { code: code && couponApplied ? D.OFFER.code : '', status: !code ? 'none' : couponApplied ? 'applied' : 'invalid' },
    };
  }

  /* ---- auth: a mobile number or an email address, plus a one-time code ---- */
  async function sendOtp(identifier) {
    await pause('write');
    const text = String(identifier || '').trim();
    const db = read();
    if (text.includes('@')) {
      const email = normaliseEmail(text);
      if (!email) throw new ApiError('bad_email', 'Enter an email such as name@example.com.', 400, { email: 'Enter an email such as name@example.com.' });
      db.otp = { email, code: DEMO_OTP, expires: Date.now() + OTP_MINUTES * 60000, tries: 0 };
    } else {
      const local = normalisePhone(text);
      if (!local) throw new ApiError('bad_phone', 'Enter a 10-digit Indian mobile number.', 400, { phone: 'Enter a 10-digit Indian mobile number.' });
      db.otp = { phone: local, code: DEMO_OTP, expires: Date.now() + OTP_MINUTES * 60000, tries: 0 };
    }
    write(db);
    /* demoCode exists only because this is a mock: a real server texts or emails the code and returns nothing. */
    return { sent: true, resendIn: 30, demoCode: DEMO_OTP };
  }

  async function verifyOtp({ phone, email, code }) {
    await pause('write');
    const db = read();
    const otp = db.otp;
    const local = email ? '' : normalisePhone(phone);
    const mail = email ? normaliseEmail(email) : '';
    if (!otp || (mail ? otp.email !== mail : otp.phone !== local)) throw new ApiError('no_code', 'Ask for a new code first.', 400);
    if (Date.now() > otp.expires) throw new ApiError('code_expired', 'That code has expired. Ask for a new one.', 400);
    if (otp.tries >= 5) throw new ApiError('too_many_tries', 'Too many wrong codes. Ask for a new one.', 429);
    if (String(code).trim() !== otp.code) {
      otp.tries += 1;
      write(db);
      throw new ApiError('wrong_code', 'That code is not right.', 400, { code: 'That code is not right.' });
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

  const cleanAddress = (address) => ({
    line1: address.line1.trim(), line2: String(address.line2 || '').trim(), city: address.city.trim(), pincode: String(address.pincode),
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
      address: physical ? { line1: address.line1.trim(), line2: (address.line2 || '').trim(), city: address.city.trim(), pincode: address.pincode } : null,
      payment: { method: paymentMethod, status: cod ? 'cash_on_delivery' : 'pending', gatewayOrderId: cod ? null : `gw_${id}` },
      /* Signed in, the order belongs to that account, even if another number or email is given for delivery. */
      owner: { guestId: db.session.guestId, phone: db.session.phone || phone, email: db.session.email || normaliseEmail(contact.email) },
      events: [{ status: cod ? 'confirmed' : 'pending_payment', at: now() }],
    };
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

  async function cancelOrder(id) {
    await pause('write');
    const db = read();
    const order = db.orders.find((o) => o.id === id);
    if (!order || !ownsOrder(order, db.session)) throw new ApiError('not_found', 'We could not find that order.', 404);
    if (!CANCELLABLE.includes(order.status)) throw new ApiError('not_cancellable', 'This order has already left the warehouse.', 409);
    order.status = 'cancelled';
    order.events.push({ status: 'cancelled', at: now() });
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
    const mine = read().reviews.filter((r) => r.bookId === bookId);
    const distribution = seed.distribution.map((d) => ({ ...d, count: d.count + mine.filter((r) => r.rating === d.rating).length }));
    const ratingCount = seed.ratingCount + mine.length;
    const average = Number((distribution.reduce((s, d) => s + d.rating * d.count, 0) / ratingCount).toFixed(1));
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
      bookId, rating, title: title.trim(), text: text.trim(), phone: db.session.phone, email: db.session.email,
      reviewer: `${first} ${last ? `${last[0]}.` : ''}`.trim(), createdAt: now(),
    };
    db.reviews.unshift(review);
    write(db);
    return { ...review, phone: undefined, email: undefined, verified: true };
  }

  const api = {
    ApiError, DEMO_OTP, setLatency, reset,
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
    normalisePhone,
    normaliseEmail,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IFApi = api;
})(typeof window !== 'undefined' ? window : globalThis);
