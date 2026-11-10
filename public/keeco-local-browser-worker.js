// Service worker for the authorized localhost origin. Never forward its proof off-origin.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open('keeco-local-browser-grant-v1');
    const stored = await cache.match('/.keeco/browser-origin-proof');
    if (!stored) return fetch(request);
    const headers = new Headers(request.headers);
    headers.set('x-keeco-browser-proof', await stored.text());
    return fetch(request, { headers, redirect: 'error' });
  })());
});
