// GM's service worker: only for daily reminders (web push). It doesn't cache anything, so GM always
// loads fresh from your computer.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() ?? {}; } catch { data = { body: event.data?.text() }; }
  event.waitUntil(self.registration.showNotification(data.title ?? 'GM', {
    body: data.body ?? 'Time for chess training.',
    icon: '/assets/icon-192.png',
    badge: '/assets/favicon-32.png',
    tag: data.tag ?? 'gm',
    data: { url: data.url ?? '/#/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/#/', self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      if (client.url !== url) await client.navigate(url).catch(() => {});
      return;
    }
    await self.clients.openWindow(url);
  })());
});
