// Hosted push notifications and authorized localhost requests share one root registration.
if (self.location && self.location.hostname === 'keeco-' + (self.location.port || (self.location.protocol === 'https:' ? '443' : '80')) + '.localhost') {
  importScripts('/keeco-local-browser-worker.js');
}
self.addEventListener('push', event => {
  let value;
  try { value = event.data?.json(); } catch { /* Show only a generic reminder. */ }
  const id = typeof value?.id === 'string' && /^[a-f0-9-]{36}$/.test(value.id) ? value.id : 'pending';
  const route = typeof value?.route === 'string' && /^\/session\/[a-f0-9-]{36}\?(?:panel=goals|highlightItem=question%3A[a-f0-9-]{36})$/.test(value.route)
    ? value.route : '/';
  event.waitUntil(self.registration.showNotification('扣嗒', {
    body: '有新的结果或待处理事项', tag: `companion:${id}`, renotify: false, data: { route }
  }));
});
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
