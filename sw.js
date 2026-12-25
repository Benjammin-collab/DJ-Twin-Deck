// Keeps a full copy of the board on the device so it opens with no internet.
// The version changes whenever any file changes; the new copy is used on the next open.
const V = 'twin-decks-fc7f521bb7', FILES = ['./', 'core.js', 'font-500.woff2', 'font-600.woff2', 'font-700.woff2', 'fontx-500.woff2', 'fontx-600.woff2', 'fontx-700.woff2', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('twin-decks-') && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
