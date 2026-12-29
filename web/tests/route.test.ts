/* The address helper the shop's pages use. It runs in a browser, so a small stand-in browser is made here. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(join(import.meta.dirname, '..', 'engine', 'route.js'), 'utf8');

function visit(address: string): { page: string; shown: string } {
  const location = new URL(address, 'https://shop.test');
  const window = {
    location,
    history: { state: null, replaceState: (_: unknown, __: string, next: string) => { location.href = new URL(next, location).href; } },
    addEventListener: () => undefined,
  } as Record<string, unknown>;
  vm.runInNewContext(source, { window, HashChangeEvent: class {}, Element: class {} });
  return { page: (window.IFRoute as { hash(): string }).hash(), shown: `${location.pathname}${location.search}` };
}

test('a link with tracking tags opens the right page and keeps the tags', () => {
  assert.deepEqual(visit('/?utm_source=whatsapp'), { page: '#/', shown: '/?utm_source=whatsapp' });
  assert.deepEqual(visit('/book/salt-road?fbclid=abc'), { page: '#/book/salt-road', shown: '/book/salt-road?fbclid=abc' });
});

test('an old address opens its new one', () => {
  assert.deepEqual(visit('/?preview=1#/book/salt-road'), { page: '#/book/salt-road', shown: '/book/salt-road?preview=1' });
});
