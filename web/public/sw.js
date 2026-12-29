/* Shows messages from the shop when its pages are closed, and opens the order when one is tapped.
   It keeps no copies of pages, so the shop is always the latest version. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const HOME = '/updates';
/* Only a page of this shop is ever opened. */
function pageOf(url) {
  try {
    const found = new URL(url || HOME, self.location.origin);
    return found.origin === self.location.origin ? found.href : new URL(HOME, self.location.origin).href;
  } catch { return new URL(HOME, self.location.origin).href; }
}

self.addEventListener('push', (event) => {
  let news = {};
  try { news = event.data ? event.data.json() : {}; } catch { /* unreadable: the plain words below are shown */ }
  event.waitUntil((async () => {
    await self.registration.showNotification(news.title || 'Inked Feather', {
      body: news.body || 'There is news about your order.', icon: '/assets/app/icon-192.png', badge: '/assets/app/badge.png',
      /* The latest step of an order takes the place of the one before. */
      ...(news.tag ? { tag: news.tag, renotify: true } : {}), data: { url: pageOf(news.url) },
    });
    for (const page of await self.clients.matchAll({ type: 'window' })) page.postMessage('news');
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = pageOf(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window' });
    /* The admin runs on the same address and must not be taken away from someone's work. */
    const shop = pages.find((page) => !/^\/(admin|staff|dev)(\/|$)/.test(new URL(page.url).pathname));
    if (!shop) return self.clients.openWindow(url);
    await shop.focus();
    return shop.navigate(url);
  })());
});
