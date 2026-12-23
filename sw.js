// Riceve le notifiche anche a gioco chiuso.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { /* messaggio vuoto */ }
  e.waitUntil(self.registration.showNotification(String(d.t || 'Ultimo Giro'), { body: String(d.b || 'Apri il gioco.'), tag: String(d.tag || 'giro'), renotify: true, icon: 'icone/192.png', badge: 'icone/badge.png', vibrate: [200, 80, 200] }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => {
    const mio = l.find(c => c.url.startsWith(self.registration.scope));
    return mio ? mio.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
