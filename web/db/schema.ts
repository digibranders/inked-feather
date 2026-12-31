/* Every table of the shop and the admin. Money is kept in paise, as whole numbers, so tax never rounds twice.
   Change a table here, then run "npm run db:generate" to write the migration. */
import { sql } from 'drizzle-orm';
import type { InvoiceBody } from '../lib/server/invoice-types.ts';
import {
  bigserial, boolean, check, date, index, integer, jsonb, pgEnum, pgSequence, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const created = () => at('created_at').notNull().defaultNow();
const updated = () => at('updated_at').notNull().defaultNow().$onUpdate(() => new Date());

export const bookFormat = pgEnum('book_format', ['hardcover', 'paperback', 'ebook']);
export const publishState = pgEnum('publish_state', ['draft', 'live', 'archived']);
export const codePurpose = pgEnum('code_purpose', ['staff', 'customer']);
export const orderStatus = pgEnum('order_status', ['pending_payment', 'confirmed', 'paid', 'packed', 'shipped', 'delivered', 'rto', 'cancelled']);
export const paymentMethod = pgEnum('payment_method', ['UPI', 'Card', 'COD']);
export const paymentStatus = pgEnum('payment_status', ['created', 'paid', 'failed', 'refunded', 'part_refunded', 'cash_due', 'cash_received']);
export const returnStatus = pgEnum('return_status', ['requested', 'approved', 'received', 'refunded', 'rejected', 'closed', 'replaced']);
export const stockReason = pgEnum('stock_reason', ['opening', 'reserved', 'released', 'sold', 'returned', 'moved', 'printed', 'corrected']);
export const reviewState = pgEnum('review_state', ['pending', 'approved', 'hidden']);

/* ---- people ---- */
export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull().default(''),
  email: text('email').unique(),
  emailVerifiedAt: at('email_verified_at'),
  phone: text('phone').unique(),
  phoneVerifiedAt: at('phone_verified_at'),
  marketingOk: boolean('marketing_ok').notNull().default(false),
  blockedAt: at('blocked_at'),
  blockedReason: text('blocked_reason'),
  createdAt: created(),
  updatedAt: updated(),
  /* "email" and "phone" above are only ever set once proven with a code. These are typed in, for deliveries, and open nothing. */
  contactEmail: text('contact_email').notNull().default(''),
  contactPhone: text('contact_phone').notNull().default(''),
}, (t) => [check('users_reachable', sql`${t.email} is not null or ${t.phone} is not null`)]);

export const roles = pgTable('roles', {
  key: text('key').primaryKey(),
  label: text('label').notNull(),
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  builtIn: boolean('built_in').notNull().default(false),
});

export const staff = pgTable('staff', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  role: text('role').notNull().references(() => roles.key),
  authorId: text('author_id').references(() => authors.id),
  active: boolean('active').notNull().default(true),
  /* Two-step sign-in: switched on by an owner, set up by the person at their next sign-in. The secret is encrypted. */
  twoStep: boolean('two_step').notNull().default(false),
  totpSecret: text('totp_secret'),
  totpLastStep: integer('totp_last_step'),
  lastSignInAt: at('last_sign_in_at'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [check('staff_email_lower', sql`${t.email} = lower(${t.email})`)]);

/* Only a hash of the token is kept, so a copy of the database cannot be used to sign in. */
export const staffSessions = pgTable('staff_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  secondStepAt: at('second_step_at'),
  secondStepTries: smallint('second_step_tries').notNull().default(0),
  expiresAt: at('expires_at').notNull(),
  createdAt: created(),
}, (t) => [index('staff_sessions_staff').on(t.staffId)]);

/* A visitor has a session before signing in, which is how a guest keeps sight of their own order. */
export const customerSessions = pgTable('customer_sessions', {
  id: id(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: at('expires_at').notNull(),
  createdAt: created(),
}, (t) => [index('customer_sessions_user').on(t.userId)]);

/* Browsers that asked for messages about orders. One for each session, and gone when it ends. */
export const pushDevices = pgTable('push_devices', {
  id: id(),
  sessionId: uuid('session_id').notNull().unique().references(() => customerSessions.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: created(),
});

export const signInCodes = pgTable('sign_in_codes', {
  id: id(),
  purpose: codePurpose('purpose').notNull(),
  target: text('target').notNull(),
  codeHash: text('code_hash').notNull(),
  tries: smallint('tries').notNull().default(0),
  ipHash: text('ip_hash').notNull(),
  expiresAt: at('expires_at').notNull(),
  usedAt: at('used_at'),
  createdAt: created(),
}, (t) => [index('sign_in_codes_target').on(t.purpose, t.target, t.createdAt), index('sign_in_codes_ip').on(t.ipHash, t.createdAt)]);

export const addresses = pgTable('addresses', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  line1: text('line1').notNull(),
  line2: text('line2').notNull().default(''),
  landmark: text('landmark').notNull().default(''),
  city: text('city').notNull(),
  state: text('state').notNull(),
  pincode: text('pincode').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: created(),
}, (t) => [
  index('addresses_user').on(t.userId),
  uniqueIndex('addresses_one_default').on(t.userId).where(sql`${t.isDefault}`),
  check('addresses_pincode', sql`${t.pincode} ~ '^[1-9][0-9]{5}$'`),
]);

/* ---- catalogue ---- */
export const authors = pgTable('authors', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  from: text('from_place').notNull().default(''),
  writes: text('writes').notNull().default(''),
  quote: text('quote').notNull().default(''),
  bio: text('bio').array().notNull().default(sql`'{}'::text[]`),
  photoUrl: text('photo_url'),
  state: publishState('state').notNull().default('draft'),
  createdAt: created(),
  updatedAt: updated(),
});

export const books = pgTable('books', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  authorId: text('author_id').notNull().references(() => authors.id),
  genre: text('genre').notNull(),
  blurb: text('blurb').notNull().default(''),
  language: text('language').notNull().default('English'),
  publisher: text('publisher').notNull().default('Inked Feather'),
  pages: integer('pages'),
  year: smallint('year'),
  coverUrl: text('cover_url'),
  hsn: text('hsn').notNull().default('4901'),
  /* The opening pages anyone may read before buying, one paragraph on each line. */
  sampleText: text('sample_text').notNull().default(''),
  look: jsonb('look').$type<Record<string, unknown>>().notNull().default({}),
  /* Editions sold on another website instead of here: printed copies and the e-book apart. */
  sales: jsonb('sales').$type<Partial<Record<'print' | 'ebook', { url: string; label: string; shop?: 'amazon' | 'flipkart' | 'other' }>>>().notNull().default({}),
  state: publishState('state').notNull().default('draft'),
  /* True for made-up catalogue entries, so they can all be removed before launch. */
  sample: boolean('sample').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('books_author').on(t.authorId), index('books_shop').on(t.state, t.genre)]);

/* One row for each way a book is sold. */
export const editions = pgTable('editions', {
  id: id(),
  bookId: text('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
  format: bookFormat('format').notNull(),
  pricePaise: integer('price_paise').notNull(),
  mrpPaise: integer('mrp_paise'),
  isbn: text('isbn').unique(),
  weightGrams: integer('weight_grams'),
  active: boolean('active').notNull().default(true),
}, (t) => [
  uniqueIndex('editions_book_format').on(t.bookId, t.format),
  check('editions_price', sql`${t.pricePaise} >= 0 and (${t.mrpPaise} is null or ${t.mrpPaise} >= ${t.pricePaise})`),
]);

export const files = pgTable('files', {
  id: id(),
  /* Empty until the book or author it was uploaded for is saved. Files left over are cleared after a day. */
  bookId: text('book_id').references(() => books.id, { onDelete: 'cascade' }),
  /* An "upload" is a big file on its way in, not checked yet. Its name says what it is meant to be. */
  kind: text('kind', { enum: ['cover', 'backdrop', 'photo', 'ebook', 'upload'] }).notNull(),
  name: text('name').notNull().default(''),
  storageKey: text('storage_key').notNull(),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  private: boolean('private').notNull(),
  linked: boolean('linked').notNull().default(false),
  createdAt: created(),
}, (t) => [index('files_book').on(t.bookId, t.kind), check('files_ebook_private', sql`${t.kind} <> 'ebook' or ${t.private}`)]);

/* ---- stock ---- */
export const warehouses = pgTable('warehouses', {
  id: text('id').primaryKey(),
  city: text('city').notNull(),
  area: text('area').notNull().default(''),
  state: text('state').notNull().default(''),
  zones: text('zones').array().notNull().default(sql`'{}'::text[]`),
  cutoff: text('cutoff').notNull().default(''),
  serves: text('serves').notNull().default(''),
  active: boolean('active').notNull().default(true),
  sortOrder: smallint('sort_order').notNull().default(0),
});

export const stock = pgTable('stock', {
  editionId: uuid('edition_id').notNull().references(() => editions.id, { onDelete: 'cascade' }),
  warehouseId: text('warehouse_id').notNull().references(() => warehouses.id),
  onHand: integer('on_hand').notNull().default(0),
  reserved: integer('reserved').notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.editionId, t.warehouseId] }),
  /* The database itself refuses to sell a copy that is not there. */
  check('stock_never_oversold', sql`${t.onHand} >= 0 and ${t.reserved} >= 0 and ${t.reserved} <= ${t.onHand}`),
]);

export const stockMoves = pgTable('stock_moves', {
  id: id(),
  editionId: uuid('edition_id').notNull().references(() => editions.id, { onDelete: 'cascade' }),
  warehouseId: text('warehouse_id').notNull().references(() => warehouses.id),
  change: integer('change').notNull(),
  reason: stockReason('reason').notNull(),
  orderId: text('order_id').references(() => orders.id),
  staffId: uuid('staff_id').references(() => staff.id),
  note: text('note').notNull().default(''),
  createdAt: created(),
}, (t) => [index('stock_moves_edition').on(t.editionId, t.createdAt)]);

/* "Tell me when it is back." */
export const stockAlerts = pgTable('stock_alerts', {
  id: id(),
  editionId: uuid('edition_id').notNull().references(() => editions.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  sentAt: at('sent_at'),
  createdAt: created(),
}, (t) => [uniqueIndex('stock_alerts_once').on(t.editionId, t.email).where(sql`${t.sentAt} is null`)]);

/* ---- selling ---- */
export const orderNumber = pgSequence('order_number', { startWith: 10500 });

export const offers = pgTable('offers', {
  code: text('code').primaryKey(),
  kind: text('kind', { enum: ['percent', 'amount', 'delivery'] }).notNull(),
  percent: smallint('percent'),
  amountPaise: integer('amount_paise'),
  minOrderPaise: integer('min_order_paise').notNull().default(0),
  genre: text('genre'),
  firstOrderOnly: boolean('first_order_only').notNull().default(false),
  usesPerCustomer: smallint('uses_per_customer').notNull().default(1),
  usesTotal: integer('uses_total'),
  startsAt: at('starts_at'),
  endsAt: at('ends_at'),
  promote: boolean('promote').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: created(),
}, (t) => [
  check('offers_code', sql`${t.code} = upper(${t.code})`),
  check('offers_percent', sql`${t.percent} is null or ${t.percent} between 1 and 100`),
]);

export const orders = pgTable('orders', {
  /* The number people read, such as IF-10481. It can be guessed, so it never opens an order by itself. */
  id: text('id').primaryKey().default(sql`'IF-' || nextval('order_number')`),
  userId: uuid('user_id').references(() => users.id),
  sessionId: uuid('session_id').references(() => customerSessions.id, { onDelete: 'set null' }),
  /* Opens a guest's order from the link in their email. */
  accessHash: text('access_hash').notNull().unique(),
  /* The browser sends one key per attempt, so a double tap makes one order. */
  requestKey: text('request_key').notNull().unique(),
  status: orderStatus('status').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  phone: text('phone').notNull(),
  address: jsonb('address').$type<{ line1: string; line2: string; landmark: string; city: string; state: string; pincode: string }>(),
  method: paymentMethod('method').notNull(),
  subtotalPaise: integer('subtotal_paise').notNull(),
  discountPaise: integer('discount_paise').notNull().default(0),
  shippingPaise: integer('shipping_paise').notNull().default(0),
  totalPaise: integer('total_paise').notNull(),
  offerCode: text('offer_code').references(() => offers.code),
  promisedBy: date('promised_by'),
  holdUntil: at('hold_until'),
  cancelReason: text('cancel_reason'),
  cancelNote: text('cancel_note'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [
  index('orders_user').on(t.userId, t.createdAt), index('orders_status').on(t.status, t.createdAt), index('orders_email').on(t.email), index('orders_phone').on(t.phone),
  check('orders_total', sql`${t.totalPaise} = ${t.subtotalPaise} - ${t.discountPaise} + ${t.shippingPaise} and ${t.totalPaise} >= 0`),
]);

/* The title, price and tax are copied in, so editing a book never changes an old order. */
export const orderLines = pgTable('order_lines', {
  id: id(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  editionId: uuid('edition_id').references(() => editions.id, { onDelete: 'set null' }),
  bookId: text('book_id').notNull(),
  title: text('title').notNull(),
  format: bookFormat('format').notNull(),
  qty: smallint('qty').notNull(),
  unitPaise: integer('unit_paise').notNull(),
  /* This line's own part of the order's discount. An offer on one subject is taken off that subject's books alone. */
  discountPaise: integer('discount_paise').notNull().default(0),
  taxPercent: smallint('tax_percent'),
  hsn: text('hsn'),
  warehouseId: text('warehouse_id').references(() => warehouses.id),
  /* When the buyer first downloaded this e-book. After that the order can no longer be cancelled for a refund. */
  downloadedAt: at('downloaded_at'),
}, (t) => [index('order_lines_order').on(t.orderId), index('order_lines_book').on(t.bookId), check('order_lines_qty', sql`${t.qty} between 1 and 10`)]);

export const orderEvents = pgTable('order_events', {
  id: id(),
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  note: text('note').notNull().default(''),
  staffId: uuid('staff_id').references(() => staff.id),
  createdAt: created(),
}, (t) => [index('order_events_order').on(t.orderId, t.createdAt)]);

export const payments = pgTable('payments', {
  id: id(),
  orderId: text('order_id').notNull().references(() => orders.id),
  gatewayOrderId: text('gateway_order_id').unique(),
  gatewayPaymentId: text('gateway_payment_id').unique(),
  status: paymentStatus('status').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  failure: text('failure'),
  /* The bank reference of the courier's payment, for cash on delivery. */
  reference: text('reference'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('payments_order').on(t.orderId)]);

/* Messages from the payment gateway. The same message twice is refused by its id. */
export const gatewayEvents = pgTable('gateway_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  body: jsonb('body').notNull(),
  handledAt: at('handled_at'),
  createdAt: created(),
});

export const shipments = pgTable('shipments', {
  id: id(),
  orderId: text('order_id').notNull().references(() => orders.id),
  warehouseId: text('warehouse_id').notNull().references(() => warehouses.id),
  courier: text('courier').notNull(),
  tracking: text('tracking').notNull(),
  trackingUrl: text('tracking_url'),
  shippedAt: at('shipped_at').notNull().defaultNow(),
  deliveredAt: at('delivered_at'),
}, (t) => [index('shipments_order').on(t.orderId)]);

/* Where a customer wants the money for a book they paid for in cash. */
export type RefundTo = { kind: 'upi'; upi: string } | { kind: 'bank'; name: string; account: string; ifsc: string };

/* A signed-in customer's cart, so it is the same on every device. Only the choices are kept; prices are worked out afresh. */
export const carts = pgTable('carts', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  lines: jsonb('lines').$type<{ bookId: string; format: 'hardcover' | 'paperback' | 'ebook'; qty: number }[]>().notNull().default([]),
  updatedAt: updated(),
  remindedAt: at('reminded_at'),
});

/* A parcel booked through Shiprocket: one for each warehouse an order leaves from. */
export const courierBookings = pgTable('courier_bookings', {
  orderId: text('order_id').notNull().references(() => orders.id),
  warehouseId: text('warehouse_id').notNull().references(() => warehouses.id),
  srOrderId: integer('sr_order_id').notNull(),
  shipmentId: integer('shipment_id').notNull(),
  awb: text('awb').notNull().default(''),
  courier: text('courier').notNull().default(''),
  labelUrl: text('label_url').notNull().default(''),
  state: text('state', { enum: ['booked', 'moving', 'delivered', 'returned'] }).notNull().default('booked'),
  cancelledAt: at('cancelled_at'),
  checkedAt: at('checked_at'),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.orderId, t.warehouseId] }), index('courier_bookings_awb').on(t.awb)]);

export const returns = pgTable('returns', {
  id: id(),
  orderLineId: uuid('order_line_id').notNull().references(() => orderLines.id),
  qty: smallint('qty').notNull(),
  reason: text('reason').notNull(),
  note: text('note').notNull().default(''),
  status: returnStatus('status').notNull().default('requested'),
  rejectedReason: text('rejected_reason'),
  refundTo: jsonb('refund_to').$type<RefundTo>(),
  /* A damaged or wrong book can be swapped for another copy instead of being refunded. */
  resolution: text('resolution', { enum: ['refund', 'replacement'] }).notNull().default('refund'),
  replacementCourier: text('replacement_courier').notNull().default(''),
  replacementTracking: text('replacement_tracking').notNull().default(''),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('returns_line').on(t.orderLineId)]);

export const refunds = pgTable('refunds', {
  id: id(),
  paymentId: uuid('payment_id').notNull().references(() => payments.id),
  returnId: uuid('return_id').references(() => returns.id),
  gatewayRefundId: text('gateway_refund_id').unique(),
  amountPaise: integer('amount_paise').notNull(),
  status: text('status', { enum: ['due', 'sent', 'done', 'failed'] }).notNull(),
  staffId: uuid('staff_id').references(() => staff.id),
  /* The bank reference of a refund staff sent by hand. */
  reference: text('reference'),
  createdAt: created(),
}, (t) => [index('refunds_payment').on(t.paymentId), check('refunds_amount', sql`${t.amountPaise} > 0`)]);

/* An invoice is written once and never changed: a mistake or a return is put right by a credit note.
   It belongs to a shop order or to a trade order. "body" is everything printed on it, as it was that day. */
export const invoices = pgTable('invoices', {
  number: text('number').primaryKey(),
  orderId: text('order_id').unique().references(() => orders.id),
  tradeId: text('trade_id').unique().references(() => tradeOrders.id),
  body: jsonb('body').$type<InvoiceBody>().notNull(),
  issuedAt: at('issued_at').notNull().defaultNow(),
}, (t) => [index('invoices_when').on(t.issuedAt), check('invoices_one_sale', sql`num_nonnulls(${t.orderId}, ${t.tradeId}) = 1`)]);

export const creditNotes = pgTable('credit_notes', {
  number: text('number').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().references(() => invoices.number),
  orderId: text('order_id').notNull().references(() => orders.id),
  /* Empty when the whole order was cancelled or came back. */
  returnId: uuid('return_id').unique().references(() => returns.id),
  body: jsonb('body').$type<InvoiceBody>().notNull(),
  issuedAt: at('issued_at').notNull().defaultNow(),
}, (t) => [index('credit_notes_when').on(t.issuedAt), index('credit_notes_order').on(t.orderId), uniqueIndex('credit_notes_whole_order').on(t.orderId).where(sql`${t.returnId} is null`)]);

/* The last number used in each series, such as IF/26-27. Taken in the same step as the invoice, so no number is ever skipped. */
export const documentCounters = pgTable('document_counters', { series: text('series').primaryKey(), last: integer('last').notNull() });

/* ---- readers ---- */
export const favourites = pgTable('favourites', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: text('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.bookId] })]);

export const reviews = pgTable('reviews', {
  id: id(),
  bookId: text('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  orderLineId: uuid('order_line_id').notNull().references(() => orderLines.id),
  rating: smallint('rating').notNull(),
  title: text('title').notNull().default(''),
  body: text('body').notNull().default(''),
  state: reviewState('state').notNull().default('pending'),
  createdAt: created(),
}, (t) => [uniqueIndex('reviews_once').on(t.bookId, t.userId), check('reviews_rating', sql`${t.rating} between 1 and 5`)]);

export const messages = pgTable('messages', {
  id: id(),
  kind: text('kind', { enum: ['contact', 'feedback'] }).notNull(),
  name: text('name').notNull().default(''),
  email: text('email').notNull().default(''),
  topic: text('topic').notNull().default(''),
  body: text('body').notNull(),
  rating: smallint('rating'),
  orderId: text('order_id').references(() => orders.id),
  reply: text('reply'),
  repliedAt: at('replied_at'),
  repliedBy: uuid('replied_by').references(() => staff.id),
  createdAt: created(),
  /* Dealt with, and no reply was needed. */
  closedAt: at('closed_at'),
});

export const newsletter = pgTable('newsletter', {
  email: text('email').primaryKey(),
  confirmedAt: at('confirmed_at'),
  leftAt: at('left_at'),
  createdAt: created(),
});

/* Everything sent to a customer, and whether it arrived. */
export const notices = pgTable('notices', {
  id: id(),
  channel: text('channel', { enum: ['email', 'sms', 'push'] }).notNull(),
  /* An address or number. For a push message, the id of the device. */
  recipient: text('recipient').notNull(),
  template: text('template').notNull(),
  orderId: text('order_id').references(() => orders.id),
  status: text('status', { enum: ['waiting', 'sent', 'failed'] }).notNull().default('waiting'),
  error: text('error'),
  createdAt: created(),
  sentAt: at('sent_at'),
  /* Messages that are not about an order carry their own words. Order messages are written when they are sent. */
  subject: text('subject'),
  body: text('body'),
}, (t) => [index('notices_order').on(t.orderId)]);

/* What staff keep about a customer. Guests have no account, so it goes by the mobile number on their orders. */
export const customerRecords = pgTable('customer_records', {
  id: id(),
  phone: text('phone').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  note: text('note').notNull().default(''),
  blockedAt: at('blocked_at'),
  blockedReason: text('blocked_reason').notNull().default(''),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('customer_records_email').on(t.email)]);

/* What visitors type in the shop's search, counted together. Nothing says who searched. */
export const searchTerms = pgTable('search_terms', {
  term: text('term').primaryKey(),
  count: integer('count').notNull().default(1),
  found: integer('found').notNull().default(0),
  lastAt: at('last_at').notNull().defaultNow(),
}, (t) => [index('search_terms_last').on(t.lastAt)]);

/* ---- the site ---- */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: updated(),
});

export const activity = pgTable('activity', {
  id: id(),
  staffId: uuid('staff_id').references(() => staff.id),
  who: text('who').notNull(),
  what: text('what').notNull(),
  subject: text('subject').notNull().default(''),
  createdAt: created(),
}, (t) => [index('activity_when').on(t.createdAt)]);

/* ---- publishing ---- */

/* An author's rates from a given day. A new agreement adds a row, so what was already earned never changes. Rates are in hundredths of a percent. */
export const royaltyRates = pgTable('royalty_rates', {
  authorId: text('author_id').notNull().references(() => authors.id),
  startsOn: date('starts_on').notNull(),
  hardcover: integer('hardcover').notNull(),
  paperback: integer('paperback').notNull(),
  ebook: integer('ebook').notNull(),
}, (t) => [primaryKey({ columns: [t.authorId, t.startsOn] }), check('royalty_rates_range', sql`least(${t.hardcover}, ${t.paperback}, ${t.ebook}) >= 0 and greatest(${t.hardcover}, ${t.paperback}, ${t.ebook}) <= 6000`)]);

export const royaltyAccounts = pgTable('royalty_accounts', {
  authorId: text('author_id').primaryKey().references(() => authors.id),
  advancePaise: integer('advance_paise').notNull().default(0),
  updatedAt: updated(),
});

export const royaltyPayouts = pgTable('royalty_payouts', {
  id: id(),
  authorId: text('author_id').notNull().references(() => authors.id),
  grossPaise: integer('gross_paise').notNull(),
  tdsPaise: integer('tds_paise').notNull(),
  netPaise: integer('net_paise').notNull(),
  reference: text('reference').notNull().unique(),
  staffId: uuid('staff_id').references(() => staff.id),
  createdAt: created(),
}, (t) => [index('royalty_payouts_author').on(t.authorId), check('royalty_payouts_sum', sql`${t.grossPaise} = ${t.tdsPaise} + ${t.netPaise} and ${t.netPaise} >= 0 and ${t.grossPaise} > 0`)]);

export const printRunNumber = pgSequence('print_run_number', { startWith: 101 });
export const printRuns = pgTable('print_runs', {
  id: text('id').primaryKey().default(sql`'P-' || nextval('print_run_number')`),
  editionId: uuid('edition_id').notNull().references(() => editions.id),
  qty: integer('qty').notNull(),
  printer: text('printer').notNull(),
  unitCostPaise: integer('unit_cost_paise').notNull(),
  due: date('due').notNull(),
  status: text('status', { enum: ['ordered', 'received', 'cancelled'] }).notNull().default('ordered'),
  /* Copies that really arrived, by warehouse. */
  split: jsonb('split').$type<Record<string, number>>(),
  receivedAt: at('received_at'),
  staffId: uuid('staff_id').references(() => staff.id),
  createdAt: created(),
}, (t) => [index('print_runs_status').on(t.status, t.createdAt), check('print_runs_amounts', sql`${t.qty} between 1 and 100000 and ${t.unitCostPaise} >= 0`)]);

export const tradeNumber = pgSequence('trade_number', { startWith: 201 });
export const tradeOrders = pgTable('trade_orders', {
  id: text('id').primaryKey().default(sql`'T-' || nextval('trade_number')`),
  shop: text('shop').notNull(),
  email: text('email').notNull(),
  address: text('address').notNull(),
  city: text('city').notNull(),
  state: text('state').notNull(),
  pincode: text('pincode').notNull(),
  gstin: text('gstin').notNull().default(''),
  discountPercent: smallint('discount_percent').notNull(),
  status: text('status', { enum: ['enquiry', 'quoted', 'confirmed', 'dispatched', 'paid', 'cancelled'] }).notNull().default('enquiry'),
  dispatchedAt: at('dispatched_at'),
  paidAt: at('paid_at'),
  reference: text('reference'),
  createdAt: created(),
  updatedAt: updated(),
}, (t) => [index('trade_orders_status').on(t.status, t.createdAt), check('trade_orders_discount', sql`${t.discountPercent} between 0 and 55`)]);

/* The quoted price stays with the order, whatever the book costs later. */
export const tradeLines = pgTable('trade_lines', {
  id: id(),
  tradeId: text('trade_id').notNull().references(() => tradeOrders.id, { onDelete: 'cascade' }),
  editionId: uuid('edition_id').references(() => editions.id, { onDelete: 'set null' }),
  bookId: text('book_id').notNull(),
  title: text('title').notNull(),
  format: bookFormat('format').notNull(),
  qty: integer('qty').notNull(),
  unitPaise: integer('unit_paise').notNull(),
  hsn: text('hsn').notNull(),
  /* Copies sent from each warehouse, once it is dispatched. */
  sentFrom: jsonb('sent_from').$type<Record<string, number>>(),
}, (t) => [index('trade_lines_order').on(t.tradeId), check('trade_lines_qty', sql`${t.qty} between 1 and 100000`)]);

export const submissionNumber = pgSequence('submission_number', { startWith: 101 });
export const submissions = pgTable('submissions', {
  id: text('id').primaryKey().default(sql`'M-' || nextval('submission_number')`),
  name: text('name').notNull(),
  email: text('email').notNull(),
  title: text('title').notNull(),
  genre: text('genre').notNull(),
  words: integer('words').notNull(),
  synopsis: text('synopsis').notNull(),
  fileKey: text('file_key').notNull(),
  fileMime: text('file_mime').notNull(),
  fileBytes: integer('file_bytes').notNull(),
  status: text('status', { enum: ['new', 'reading', 'offer', 'declined'] }).notNull().default('new'),
  note: text('note').notNull().default(''),
  staffId: uuid('staff_id').references(() => staff.id),
  createdAt: created(),
}, (t) => [index('submissions_status').on(t.status, t.createdAt)]);

/* Visits to the shop. The visitor is a random word made by their own browser: no name, address or IP is kept. */
export const pageViews = pgTable('page_views', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  createdAt: created(),
  visitor: text('visitor').notNull(),
  visit: text('visit').notNull(),
  path: text('path').notNull(),
  source: text('source').notNull(),
  country: text('country').notNull(),
  device: text('device').notNull(),
  browser: text('browser').notNull(),
}, (t) => [index('page_views_when').on(t.createdAt)]);
