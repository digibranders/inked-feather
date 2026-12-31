/* The shop's API on the real server. It has the same functions as site/js/api.js, which stays as the mock for the design
   files and their tests. The sync script puts this file in its place when a database is set up. */
(function (root) {
  'use strict';

  const D = root.IFData;
  const RESEND_SECONDS = 30;
  const RETURN_DAYS = 7;
  /* The same lists as web/lib/server/orders.ts, which decides. */
  const RETURN_REASONS = { damaged: 'It arrived damaged', wrong_book: 'Wrong book sent', not_as_described: 'Not as described', changed_mind: 'I changed my mind', other: 'Something else' };
  const CANCEL_REASONS = {
    delayed: 'Delivery is taking too long', wrong_format: 'Wrong book or format ordered', duplicate: 'Duplicate order',
    not_needed: 'Book not required anymore', payment: 'Cash or payment issue', mistake: 'Ordered by mistake', address: 'Want to change the delivery address',
  };
  const MESSAGE_TOPICS = ['Order or delivery', 'Returns and refunds', 'Books and authors', 'Trade and bulk orders', 'Something else'];
  const FEEDBACK_TOPICS = ['Finding books', 'Cart and checkout', 'Delivery', 'Reading and e-books', 'Something else'];

  class ApiError extends Error {
    constructor(code, message, status = 400, fields = {}, retryIn = undefined) {
      super(message);
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
      this.fields = fields;
      if (retryIn !== undefined) this.retryIn = retryIn;
    }
  }

  const TIMEOUT_MS = 20000;
  /* A manuscript can be a large file on a slow line, so a form is given longer. */
  const UPLOAD_MS = 180000;
  async function call(method, path, body) {
    const form = typeof FormData === 'function' && body instanceof FormData;
    let response;
    try {
      response = await fetch(`/api/${path}`, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(form ? UPLOAD_MS : TIMEOUT_MS),
        ...(body === undefined ? {} : form ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError('offline', 'We could not reach the shop. Check your internet and try again.', 0);
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data !== null) return data;
    const { code = 'unavailable', message = 'Something went wrong on our side. Please try again in a moment.', fields = {}, retryIn } = (data && data.error) || {};
    throw new ApiError(code, message, response.status, fields, retryIn);
  }
  const get = (path, query) => call('GET', query ? `${path}?${new URLSearchParams(query)}` : path);
  const post = (path, body) => call('POST', path, body);

  /* The live server cannot take a request over 4.5 MB, so a bigger manuscript goes straight to the file storage first. It is
     remembered, so a mistake elsewhere in the form does not mean sending it again. */
  const STRAIGHT_OVER = 4 * 1000 * 1000;
  const sentAhead = new WeakMap();
  async function sendManuscript(form) {
    const file = form.get('file');
    if (!file || typeof file === 'string' || file.size <= STRAIGHT_OVER) return post('shop/manuscripts', form);
    if (!sentAhead.has(file)) {
      const { link } = await post('shop/manuscripts/start', { email: form.get('email'), size: file.size });
      if (!link) return post('shop/manuscripts', form);
      const sent = await fetch(link.url, { method: 'PUT', body: file, signal: AbortSignal.timeout(UPLOAD_MS) }).catch(() => null);
      if (!sent || !sent.ok) throw new ApiError('offline', 'Your manuscript could not be sent. Check your internet and try again.', 0);
      sentAhead.set(file, link.id);
    }
    form.delete('file');
    form.set('upload', sentAhead.get(file));
    try {
      return await post('shop/manuscripts', form);
    } catch (error) {
      if (error.code === 'no_file') sentAhead.delete(file);
      throw error;
    }
  }

  /* Quick checks while typing. The server checks again. */
  function normalisePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    const local = digits.replace(/^(?:91|0)(?=\d{10}$)/, '');
    return /^[6-9]\d{9}$/.test(local) ? local : '';
  }
  const normaliseEmail = (value) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim()) ? String(value).trim().toLowerCase() : '');

  const orders = {
    get: (id) => get('orders', { id }),
    list: () => get('orders'),
    cancel: (orderId, { reason = '', note = '' } = {}) => post('orders/cancel', { orderId, reason, note }),
    find: ({ orderId, email }) => post('orders/find', { orderId, email }),
  };

  /* What customers wrote. A made-up book that nobody has reviewed keeps its samples, which are labelled so. */
  async function listReviews(bookId) {
    const book = D.bookById(bookId);
    if (!book) throw new ApiError('not_found', 'Book not found.', 404);
    const real = await get('reviews', { book: bookId });
    const { reviews, ...rest } = D.reviewData(real.reviews.length ? { ...book, ratings: real.ratings } : { ...book, ratings: undefined });
    const shown = real.reviews.length ? real.reviews : reviews.map((r) => ({ ...r, verified: false }));
    return { ...rest, reviewCount: shown.length, reviews: shown };
  }

  root.IFApi = {
    /* Tells the screens to leave out everything that only makes sense in the demo. */
    remote: true,
    ApiError, RESEND_SECONDS, RETURN_DAYS, RETURN_REASONS, CANCEL_REASONS,
    push: { on: (device) => post('push', device), off: () => call('DELETE', 'push') },
    delivery: (query) => get('shop/delivery', query),
    price: (payload) => post('shop/quote', payload),
    pincode: (pincode) => get('shop/pincode', { pincode }),
    auth: {
      sendOtp: (contact) => post('auth/code', { contact: String(contact || '') }),
      verify: ({ phone, email, code }) => post('auth/session', { contact: email || phone || '', code: String(code || '') }),
      me: () => get('me'),
      signOut: () => call('DELETE', 'auth/session'),
      deleteAccount: () => call('DELETE', 'me'),
    },
    favourites: {
      set: async (bookId, keep) => (await post('me/favourites', { bookId, keep })).favourites,
      merge: async (add) => (await post('me/favourites', { add })).favourites,
    },
    checkout: (payload) => post('checkout', payload),
    cart: {
      get: () => get('me/cart'),
      save: (lines) => call('PUT', 'me/cart', { lines }),
      reminders: (on) => call('PUT', 'me/cart', { reminders: on }),
    },
    profile: {
      get: () => get('me/profile'),
      update: (details) => call('PUT', 'me/profile', details),
      remember: (details) => post('me/profile', details),
      saveAddress: (address) => post('me/addresses', address),
      removeAddress: (id) => call('DELETE', `me/addresses?${new URLSearchParams({ id })}`),
    },
    payments: {
      start: (orderId) => post('payments/start', { orderId }),
      gatewayCharge: async ({ orderId, outcome = 'success' }) => ({ orderId, ...(await post('payments/test-charge', { orderId, outcome: outcome === 'success' ? 'success' : 'failure' })) }),
      verify: (proof) => post('payments/verify', proof),
    },
    orders,
    returns: { overview: () => get('orders/returns'), request: (details) => post('orders/returns', details) },
    reviews: { list: listReviews, eligibility: (bookId) => get('reviews/mine', { book: bookId }), create: (review) => post('reviews', review) },
    library: {
      list: () => get('library'),
      /* A link to the file. It works for a few minutes and for this account only. */
      download: (bookId) => post('library', { bookId }),
    },
    manuscripts: { send: sendManuscript, genres: ['Fiction', 'Non-fiction', 'Poetry', 'Children', 'Something else'] },
    contact: { send: (message) => post('shop/contact', message), topics: MESSAGE_TOPICS },
    feedback: { send: (feedback) => post('shop/feedback', feedback), topics: FEEDBACK_TOPICS },
    stockAlerts: { ask: (details) => post('shop/stock-alerts', details) },
    newsletter: { join: (email) => post('shop/newsletter', { email }) },
    /* Counting a search must never get in the reader's way. */
    searches: { record: (term, found) => post('shop/searches', { term, found }).catch(() => {}) },
    normalisePhone,
    normaliseEmail,
  };
}(window));
