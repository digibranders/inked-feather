'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../site/js/data.js');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });
test.beforeEach(() => api.reset());

test('an edition sold on another website cannot be priced or ordered here', async () => {
  const book = data.bookById('salt-road');
  book.sales = { print: { url: 'https://www.amazon.in/dp/1', label: 'Amazon' } };
  try {
    await assert.rejects(api.price({ lines: [{ bookId: 'salt-road', format: 'paperback', qty: 1 }] }),
      (e) => e instanceof api.ApiError && e.code === 'sold_elsewhere' && /Amazon/.test(e.message));
    /* The e-book of the same book is still sold here. */
    assert.ok((await api.price({ lines: [{ bookId: 'salt-road', format: 'ebook', qty: 1 }] })).total > 0);
  } finally { delete book.sales; }
});
