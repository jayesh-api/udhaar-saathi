// Offline support. Network first, so a new deployment shows up right away; the cache is the fallback.
const CACHE = 'udhaar-v1';
const SHELL = [
  '/', '/index.html', '/style.css', '/logic.js', '/app.js', '/qrcode.js', '/manifest.webmanifest',
  '/fonts/kalam-latin-700-normal.woff2', '/fonts/kalam-latin-ext-700-normal.woff2', '/fonts/kalam-devanagari-700-normal.woff2',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      return hit || (e.request.mode === 'navigate' ? await cache.match('/') : null) || Response.error();
    }
  })());
});
