import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { createServer, request as httpRequest, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerDevUiProxy } from '../apps/api/src/devUi.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture() {
  let pending: ServerResponse | undefined;
  let received: (() => void) | undefined;
  const requested = new Promise<void>((resolve) => {
    received = resolve;
  });
  let finish: (() => void) | undefined;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const upstream = createServer((request, response) => {
    if (request.url === '/stream' || request.url === '/headers') {
      pending = response;
      response.once('close', () => finish?.());
      received?.();
      if (request.url === '/stream') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.write('first chunk');
      }
    } else if (request.url === '/compressed') {
      response.writeHead(200, { 'content-encoding': 'gzip', 'set-cookie': ['one=1', 'two=2'] });
      response.end(gzipSync('vite compressed page'));
    } else {
      response.end('vite page');
    }
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  cleanup.push(async () => {
    upstream.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      upstream.close((error) => (error ? reject(error) : resolve()))
    );
  });
  const app = Fastify();
  app.get('/health/live', async () => ({ alive: true }));
  registerDevUiProxy(app, new URL(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`));
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  cleanup.push(() => app.close());
  return { url, closed, requested, close: () => app.close(), interrupt: () => pending?.destroy() };
}

describe('development UI streaming proxy', () => {
  it('survives an upstream disconnect after response headers and continues serving API and UI', async () => {
    const proxy = await fixture();
    const response = await fetch(`${proxy.url}/stream`);
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first chunk');
    proxy.interrupt();
    await expect(reader.read()).rejects.toThrow();
    expect(await (await fetch(`${proxy.url}/health/live`)).json()).toEqual({ alive: true });
    expect(await (await fetch(proxy.url)).text()).toBe('vite page');
  });

  it('closes the upstream stream when the browser cancels its response', async () => {
    const proxy = await fixture();
    const controller = new AbortController();
    const response = await fetch(`${proxy.url}/stream`, { signal: controller.signal });
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    await expect(reader.read()).rejects.toThrow();
    await proxy.closed;
    expect(await (await fetch(`${proxy.url}/health/live`)).json()).toEqual({ alive: true });
  });
  it('cancels upstream even when the browser leaves before any headers arrive', async () => {
    const proxy = await fixture();
    const controller = new AbortController();
    const response = fetch(`${proxy.url}/headers`, { signal: controller.signal });
    const rejected = expect(response).rejects.toThrow();
    await proxy.requested;
    controller.abort();
    await rejected;
    await proxy.closed;
    expect(await (await fetch(`${proxy.url}/health/live`)).json()).toEqual({ alive: true });
  });

  it('closes pending requests during application shutdown before upstream headers', async () => {
    const proxy = await fixture();
    const response = fetch(`${proxy.url}/headers`);
    await proxy.requested;
    const closing = proxy.close();
    expect((await response).status).toBe(502);
    await closing;
    await proxy.closed;
  });

  it('preserves compressed bytes and multiple cookies', async () => {
    const proxy = await fixture();
    const response = await fetch(`${proxy.url}/compressed`);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.getSetCookie()).toEqual(['one=1', 'two=2']);
    expect(await response.text()).toBe('vite compressed page');
  });
  it('survives repeated concurrent browser cancellation', async () => {
    const proxy = await fixture();
    for (let batch = 0; batch < 5; batch++) {
      await Promise.all(
        Array.from({ length: 8 }, async () => {
          await new Promise<void>((resolve, reject) => {
            const request = httpRequest(`${proxy.url}/stream`, { agent: false }, (response) => {
              response.once('data', () => request.destroy());
              response.once('close', resolve);
              response.on('error', () => {});
            });
            request.on('error', reject);
            request.end();
          });
        })
      );
      expect(await (await fetch(`${proxy.url}/health/live`)).json()).toEqual({ alive: true });
    }
  });
});
