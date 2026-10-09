import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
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
  let finish: (() => void) | undefined;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const upstream = createServer((request, response) => {
    if (request.url === '/stream') {
      pending = response;
      response.once('close', () => finish?.());
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('first chunk');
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
  return { url, closed, interrupt: () => pending?.destroy() };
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
});
