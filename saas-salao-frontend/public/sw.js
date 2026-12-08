// Service worker do portal do profissional (PWA): guarda a casca do app
// para abrir rápido/offline e mostra as notificações push do salão.
const CACHE = 'portal-v1';
const CASCA = ['/', '/portal', '/manifest.webmanifest', '/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Navegação: rede primeiro, cache se offline. API nunca é cacheada.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).pathname.startsWith('/api')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/portal').then((r) => r || caches.match('/'))));
    return;
  }
  if (new URL(req.url).origin === self.location.origin) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copia = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copia));
        return res;
      }))
    );
  }
});

self.addEventListener('push', (e) => {
  let n = { titulo: 'Salão', corpo: '', url: '/portal' };
  try { n = { ...n, ...e.data.json() }; } catch { if (e.data) n.corpo = e.data.text(); }
  e.waitUntil(self.registration.showNotification(n.titulo, { body: n.corpo, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: n.url } }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/portal';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
      const aberta = ws.find((w) => new URL(w.url).pathname === url);
      return aberta ? aberta.focus() : self.clients.openWindow(url);
    })
  );
});
