// CoolFix service worker: shows alerts about customer activity and opens the right screen when one
// is tapped. It doesn't cache anything, so the app always loads fresh from the server.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let alert = {};
  try {
    alert = event.data ? event.data.json() : {};
  } catch {
    alert = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(self.registration.showNotification(alert.title || 'CoolFix', {
    body: alert.body || 'Something new from a customer.',
    icon: 'img/icon-192.png',
    badge: 'img/badge-96.png',
    tag: alert.tag || undefined,
    renotify: Boolean(alert.tag),
    data: { url: alert.url || '#/notifications' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = event.notification.data?.url || '#/notifications';
  const scope = new URL(self.registration.scope);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // An open technician app (not the customer portal) just switches to the right screen.
    const app = windows.find((w) => {
      const u = new URL(w.url);
      return u.origin === scope.origin && (u.pathname === scope.pathname || u.pathname === scope.pathname + 'index.html');
    });
    if (app) {
      await app.focus();
      app.postMessage({ type: 'coolfix:open', hash });
      return;
    }
    await self.clients.openWindow(scope.pathname + hash);
  })());
});
