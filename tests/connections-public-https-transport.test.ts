import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPublicHttpsTransport } from '@keeco/connections';

// Inspect the actual Node HTTPS call boundary; this is not a live provider/TLS acceptance.
const wire = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('node:https', async (original) => ({
  ...(await original<typeof import('node:https')>()),
  request: wire.request
}));
let sentBody: Uint8Array | undefined;
let outgoing: EventEmitter & { end(body?: Uint8Array): void; destroy(error?: Error): void };
let response: Readable & { statusCode: number; rawHeaders: string[]; complete: boolean };
beforeEach(() => {
  wire.request.mockReset();
  sentBody = undefined;
  response = Object.assign(Readable.from([Buffer.from('{"ok":true}')]), {
    statusCode: 200,
    rawHeaders: ['Content-Type', 'application/json'],
    complete: true
  });
  wire.request.mockImplementation((_options: unknown, callback: (response: unknown) => void) => {
    outgoing = Object.assign(new EventEmitter(), {
      end(body?: Uint8Array) {
        sentBody = body;
        callback(response);
      },
      destroy(error?: Error) {
        response.destroy();
        if (error) outgoing.emit('error', error);
        outgoing.emit('close');
      }
    });
    return outgoing;
  });
});
afterEach(() => {
  response.destroy();
});
const resolver = async () => [{ address: '8.8.8.8' }];

it('pins the checked address while preserving TLS servername, certificate verification and Host', async () => {
  const transport = createPublicHttpsTransport({ resolveAddresses: resolver });
  const request = new Request('https://service.example:8443/path?q=1', {
    method: 'POST',
    body: '{"value":1}',
    headers: { 'content-type': 'application/json' }
  });
  const prepared = await transport.prepare(request);
  expect(wire.request).not.toHaveBeenCalled();
  const authorized = new Request(request, {
    headers: {
      authorization: 'Bearer secret',
      host: 'attacker.example',
      'content-type': 'application/json'
    }
  });
  const result = await prepared.send(authorized);
  expect(wire.request.mock.calls[0]![0]).toMatchObject({
    hostname: '8.8.8.8',
    servername: 'service.example',
    rejectUnauthorized: true,
    agent: false,
    port: 8443,
    path: '/path?q=1',
    method: 'POST',
    headers: expect.objectContaining({
      host: 'service.example:8443',
      authorization: 'Bearer secret'
    })
  });
  expect(Buffer.from(sentBody!).toString()).toBe('{"value":1}');
  expect(await result.json()).toEqual({ ok: true });
  await expect(prepared.send(authorized)).rejects.toThrow();
  expect(wire.request).toHaveBeenCalledOnce();
});

it('uses the desktop proxy for a fixed origin and preserves the target hostname for TLS', async () => {
  const url = 'https://accounts.feishu.cn/oauth/v1/app/registration';
  const origin = new URL(url).origin;
  const resolve = vi.fn(async () => ({ proxyUrl: 'http://127.0.0.1:7890' }));
  const resolveAddresses = vi.fn(async () => [{ address: '198.18.0.19' }]);
  const transport = createPublicHttpsTransport({
    systemProxy: { origins: [origin], resolve },
    resolveAddresses
  });
  const request = new Request(url);
  const prepared = await transport.prepare(request);
  expect(resolve).toHaveBeenCalledWith(url);
  expect(resolveAddresses).not.toHaveBeenCalled();
  expect(wire.request).not.toHaveBeenCalled();
  await prepared.send(request);
  expect(wire.request.mock.calls[0]![0]).toMatchObject({
    hostname: 'accounts.feishu.cn',
    servername: 'accounts.feishu.cn',
    rejectUnauthorized: true,
    agent: { proxy: new URL('http://127.0.0.1:7890') }
  });
  await expect(transport.prepare(new Request('https://other.example'))).rejects.toThrow();
  expect(resolve).toHaveBeenCalledOnce();
});

it('checks public DNS on DIRECT and refuses an invalid proxy route before sending', async () => {
  const origin = 'https://accounts.feishu.cn';
  const request = new Request(origin);
  const resolve = vi
    .fn()
    .mockResolvedValueOnce({ proxyUrl: null })
    .mockResolvedValueOnce({ proxyUrl: 'file:///tmp/proxy' });
  const resolveAddresses = vi.fn(async () => [{ address: '198.18.0.19' }]);
  const transport = createPublicHttpsTransport({
    systemProxy: { origins: [origin], resolve },
    resolveAddresses
  });
  await expect(transport.prepare(request)).rejects.toThrow();
  await expect(transport.prepare(request)).rejects.toThrow();
  expect(resolveAddresses).toHaveBeenCalledOnce();
  expect(wire.request).not.toHaveBeenCalled();
});

it.each([
  [{ address: '127.0.0.1' }],
  [{ address: '8.8.8.8' }, { address: '10.0.0.1' }],
  [{ address: '::ffff:127.0.0.1' }],
  [{ address: 'fe80::1' }],
  []
])('refuses any unsafe or empty DNS answer before creating a socket: %j', async (...answers) => {
  const transport = createPublicHttpsTransport({ resolveAddresses: async () => answers });
  await expect(transport.prepare(new Request('https://service.example'))).rejects.toThrow();
  expect(wire.request).not.toHaveBeenCalled();
});

it.each(['http://service.example', 'https://127.0.0.1', 'https://[::1]'])(
  'refuses unsafe URL %s before DNS',
  async (url) => {
    const resolveAddresses = vi.fn(resolver);
    const transport = createPublicHttpsTransport({ resolveAddresses });
    await expect(transport.prepare(new Request(url))).rejects.toThrow();
    expect(resolveAddresses).not.toHaveBeenCalled();
    expect(wire.request).not.toHaveBeenCalled();
  }
);

it('bounds the request before opening a socket and cannot send a prepared body to a new URL', async () => {
  const transport = createPublicHttpsTransport({ resolveAddresses: resolver, maxRequestBytes: 8 });
  await expect(
    transport.prepare(
      new Request('https://service.example', { method: 'POST', body: 'too-long-body' })
    )
  ).rejects.toThrow();
  const prepared = await transport.prepare(
    new Request('https://service.example', { method: 'POST', body: '{}' })
  );
  await expect(
    prepared.send(new Request('https://other.example', { method: 'POST', body: '{}' }))
  ).rejects.toThrow();
  expect(wire.request).not.toHaveBeenCalled();
});

it('bounds response bytes and destroys a response exceeding the cap', async () => {
  const transport = createPublicHttpsTransport({ resolveAddresses: resolver, maxResponseBytes: 8 });
  const request = new Request('https://service.example');
  const prepared = await transport.prepare(request);
  await expect(prepared.send(request)).rejects.toThrow();
  expect(response.destroyed).toBe(true);
});

it('cancels unresolved DNS without waiting for it and never opens a socket later', async () => {
  let release!: (addresses: { address: string }[]) => void;
  const resolveAddresses = vi.fn(
    () =>
      new Promise<{ address: string }[]>((resolve) => {
        release = resolve;
      })
  );
  const transport = createPublicHttpsTransport({ resolveAddresses });
  const abort = new AbortController();
  const pending = transport.prepare(
    new Request('https://service.example', { signal: abort.signal })
  );
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(() => expect(resolveAddresses).toHaveBeenCalledOnce());
  abort.abort(new Error('cancelled'));
  expect(await outcome).toBeInstanceOf(Error);
  release([{ address: '8.8.8.8' }]);
  expect(wire.request).not.toHaveBeenCalled();
});

it('destroys the outgoing request when the owner cancels while the response body is pending', async () => {
  response.destroy();
  response = Object.assign(new Readable({ read() {} }), {
    statusCode: 200,
    rawHeaders: [],
    complete: false
  });
  const transport = createPublicHttpsTransport({ resolveAddresses: resolver });
  const abort = new AbortController();
  const request = new Request('https://service.example', { signal: abort.signal });
  const prepared = await transport.prepare(request);
  const pending = prepared.send(request);
  const outcome = pending.catch((error: unknown) => error);
  await vi.waitFor(() => expect(wire.request).toHaveBeenCalledOnce());
  abort.abort(new Error('cancelled'));
  expect(await outcome).toBeInstanceOf(Error);
  expect(response.destroyed).toBe(true);
});

it('cancels a stalled request body before DNS or socket creation', async () => {
  const resolveAddresses = vi.fn(resolver);
  const transport = createPublicHttpsTransport({ resolveAddresses });
  const abort = new AbortController();
  const request = new Request('https://service.example', {
    method: 'POST',
    body: new ReadableStream(),
    signal: abort.signal,
    duplex: 'half'
  } as RequestInit & { duplex: 'half' });
  const pending = transport.prepare(request);
  const outcome = pending.catch((error: unknown) => error);
  abort.abort(new Error('body-cancelled'));
  expect(await outcome).toBeInstanceOf(Error);
  expect(resolveAddresses).not.toHaveBeenCalled();
  expect(wire.request).not.toHaveBeenCalled();
  void request.body?.cancel().catch(() => undefined);
});
