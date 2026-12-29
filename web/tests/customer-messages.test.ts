import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { forgetCustomers, freshShop } from './customer-helpers.ts';
import { closeDatabase, database } from '../db/client.ts';
import { messages } from '../db/schema.ts';
import { sendContact, sendFeedback } from '../lib/server/customer-messages.ts';

const LETTER = { name: 'Asha Rao', email: 'Asha@Example.com', topic: 'Order or delivery', text: 'Where is my parcel please?' };

before(freshShop);
after(closeDatabase);
beforeEach(forgetCustomers);

test('a message from the contact form is kept for the publisher', async () => {
  await sendContact(LETTER, 'here');
  assert.partialDeepStrictEqual((await database().select().from(messages))[0], { kind: 'contact', name: 'Asha Rao', email: 'asha@example.com', body: LETTER.text });
  await assert.rejects(sendContact(LETTER, 'here'), { code: 'too_soon' });
});

test('an unfinished message or rating is refused with what to fix', async () => {
  await assert.rejects(sendContact({ ...LETTER, text: 'hi', topic: 'x' }, 'here'), (e: { fields: object }) => { assert.deepEqual(Object.keys(e.fields).sort(), ['text', 'topic']); return true; });
  await assert.rejects(sendFeedback({ rating: 9, topic: 'Delivery' }, 'here'), { code: 'invalid' });
  await sendFeedback({ rating: 4, topic: 'Delivery', text: 'Quick', page: '/cart' }, 'here');
  assert.partialDeepStrictEqual((await database().select().from(messages))[0], { kind: 'feedback', rating: 4, body: 'Quick\n\nSent from /cart' });
});
