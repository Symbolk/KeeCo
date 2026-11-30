// Open session links from notifications delivered by earlier versions.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = event.notification.data?.route;
  const target = new URL(typeof route === 'string' && /^\/session\/[a-f0-9-]{36}\?(?:panel=goals|highlightItem=question%3A[a-f0-9-]{36})$/.test(route) ? route : '/', self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const window = windows.find(item => new URL(item.url).origin === target.origin);
    if (window) { await window.navigate(target.href); await window.focus(); }
    else await self.clients.openWindow(target.href);
  })());
});
