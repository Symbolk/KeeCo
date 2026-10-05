import { createServer, request as proxyRequest } from 'node:http';

// Legacy manual proxy; Nginx now routes /ux/ directly to the existing gateway.
// This server is no longer required. Reuse the application's actual HTML entry;
// React Router owns the /ux basename, including reloads of nested business pages.
// Assets and APIs retain their existing same-origin URLs and authorization.
const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end();
    return;
  }
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (pathname === '/unified-flow' || pathname === '/ux') {
    response.writeHead(308, { Location: `${pathname}/` });
    response.end();
    return;
  }
  if (!['/unified-flow/', '/ux/'].some((prefix) => pathname.startsWith(prefix))) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }
  const upstream = proxyRequest(
    {
      hostname: '127.0.0.1',
      port: 4310,
      path: '/',
      method: request.method,
      headers: { Host: request.headers.host ?? 'localhost:8080', Accept: 'text/html' }
    },
    (incoming) => {
      response.writeHead(incoming.statusCode ?? 502, {
        'Content-Type': incoming.headers['content-type'] ?? 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      incoming.pipe(response);
    }
  );
  upstream.setTimeout(10_000, () => upstream.destroy(new Error('UI entry timeout')));
  upstream.on('error', () => {
    if (!response.headersSent)
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('KeeCo development UI is unavailable. Start the API gateway and Vite UI.');
  });
  response.on('close', () => upstream.destroy());
  upstream.end();
});
server.listen(5188, '127.0.0.1', () =>
  console.log('KeeCo live UX review: http://localhost:8080/ux')
);
