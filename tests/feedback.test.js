'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../site/js/api.js');

api.setLatency({ read: 0, write: 0 });
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof api.ApiError && e.code === code);

test.beforeEach(() => api.reset());

test('feedback needs a rating from 1 to 5 and a topic', async () => {
  await rejects(api.feedback.send({ topic: api.feedback.topics[0] }), 'invalid');
  await rejects(api.feedback.send({ rating: 6, topic: api.feedback.topics[0] }), 'invalid');
  await rejects(api.feedback.send({ rating: 4, topic: 'Nonsense' }), 'invalid');
});

test('the note and email are optional, but an email must be valid and the note short', async () => {
  const saved = await api.feedback.send({ rating: 5, topic: api.feedback.topics[1] });
  assert.match(saved.id, /^FB-/);
  await rejects(api.feedback.send({ rating: 3, topic: api.feedback.topics[0], email: 'not-an-email' }), 'invalid');
  await rejects(api.feedback.send({ rating: 3, topic: api.feedback.topics[0], text: 'x'.repeat(1001) }), 'invalid');
  const full = await api.feedback.send({ rating: 2, topic: api.feedback.topics[2], text: ' Slow delivery ', email: 'a@b.co', page: '#/books' });
  assert.notEqual(full.id, saved.id);
});
