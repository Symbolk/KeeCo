import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { createModelProviderFetch } from '@keeco/model-gateway';
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('uses a trusted personal HTTPS proxy without resolving a virtual origin IP or retrying direct', async () => {
  const seen: string[] = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    seen.push(req.url!);
    expect(req.headers.authorization).toBeUndefined();
    expect(req.headers['proxy-authorization']).toBeUndefined();
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        proxy.closeAllConnections();
        proxy.close(() => resolve());
      })
  );
  const resolve = vi.fn(async () => [{ address: '198.18.0.31', family: 4 }]);
  const systemProxy = vi.fn(
    async () => `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  );
  const transport = createModelProviderFetch({
    allowPrivate: true,
    resolve: resolve as never,
    systemProxy
  });
  const response = await transport('https://provider.example/v1/chat/completions', {
    signal: AbortSignal.timeout(3000),
    headers: { authorization: 'Bearer fixture-only', 'proxy-authorization': 'must-not-forward' }
  });
  expect(response.status).toBe(407);
  await response.text();
  expect(seen).toEqual(['provider.example:443']);
  expect(resolve).not.toHaveBeenCalled();
  expect(systemProxy).toHaveBeenCalledTimes(1);
});

it('keeps Web DNS validation and metadata blocking independent of desktop proxy routing', async () => {
  const systemProxy = vi.fn(async () => 'http://127.0.0.1:9');
  const resolve = vi.fn(async () => [{ address: '198.18.0.31', family: 4 }]);
  await expect(
    createModelProviderFetch({ allowPrivate: false, resolve: resolve as never, systemProxy })(
      'https://provider.example/'
    )
  ).rejects.toMatchObject({ dispatched: false });
  const personal = createModelProviderFetch({ allowPrivate: true, systemProxy });
  for (const url of [
    'https://169.254.169.254/',
    'https://198.18.0.31/',
    'https://metadata.google.internal/'
  ])
    await expect(personal(url)).rejects.toMatchObject({ dispatched: false });
  expect(systemProxy).not.toHaveBeenCalled();
});

it('cancels a stalled host proxy lookup before a request is dispatched', async () => {
  const controller = new AbortController();
  const transport = createModelProviderFetch({
    allowPrivate: true,
    systemProxy: () => new Promise(() => {})
  });
  const result = transport('https://provider.example/', { signal: controller.signal });
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
});
