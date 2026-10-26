import { createServer, Socket } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { SocketHostControlTransport } from '../apps/api/src/host-key-provider.js';

const connectionFactory = vi.hoisted(() => ({ override: undefined as (() => Socket) | undefined }));
vi.mock('node:net', async (load) => {
  const original = await load<typeof import('node:net')>();
  return {
    ...original,
    createConnection: (...args: Parameters<typeof original.createConnection>) =>
      connectionFactory.override?.() ?? original.createConnection(...args)
  };
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  connectionFactory.override = undefined;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listener(onLine: (socket: Socket, message: Record<string, unknown>) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-control-race-'));
  const socketPath = join(directory, 'control.sock');
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', (data: string) => {
      buffer += data;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        onLine(socket, JSON.parse(line));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  return { socketPath, handshakePath: join(directory, 'nonce'), server };
}
function reply(socket: Socket, message: Record<string, unknown>, result: unknown) {
  socket.write(`${JSON.stringify({ v: 1, id: message.id, ok: true, result })}\n`);
}

it('does not dispatch overlapping operations until the hello response is validated', async () => {
  const hello = deferred<{ socket: Socket; message: Record<string, unknown> }>();
  const operations: unknown[] = [];
  const options = await listener((socket, message) => {
    operations.push(message.op);
    if (message.op === 'hello') hello.resolve({ socket, message });
    else reply(socket, message, { state: 'available' });
  });
  const transport = new SocketHostControlTransport({
    ...options,
    nonceReader: async () => 'a'.repeat(64)
  });
  cleanups.push(() => transport.close());
  const first = transport.request('vault.status', {}, 1000);
  const gate = await hello.promise;
  const second = transport.request('vault.list', {}, 1000);
  // Observe the actual wire while the authenticated hello reply is withheld.
  await delay(30);
  const beforeHello = operations.slice();
  reply(gate.socket, gate.message, { protocol: 1 });
  await Promise.all([first, second]);
  expect(beforeHello).toEqual(['hello']);
});

it('closing during nonce read cannot open a late socket or complete the request', async () => {
  let connections = 0;
  const options = await listener((socket, message) =>
    reply(socket, message, message.op === 'hello' ? { protocol: 1 } : {})
  );
  options.server.on('connection', () => connections++);
  const nonce = deferred<string>();
  const transport = new SocketHostControlTransport({
    ...options,
    nonceReader: () => nonce.promise
  });
  cleanups.push(() => transport.close());
  const pending = transport.request('vault.status', {}, 1000).then(
    (value) => ({ value }),
    (error) => ({ error })
  );
  await transport.close();
  nonce.resolve('a'.repeat(64));
  const result = await pending;
  expect(result).toMatchObject({ error: { code: 'host_control_closed' } });
  expect(connections).toBe(0);
});

it('close settles a nonce read that has not returned', async () => {
  const nonce = deferred<string>();
  const transport = new SocketHostControlTransport({
    socketPath: '/unused',
    handshakePath: '/unused',
    nonceReader: () => nonce.promise
  });
  const pending = transport.request('vault.status', {}, 1000).catch((error) => error);
  await transport.close();
  expect(await Promise.race([pending, delay(100).then(() => 'hung')])).toMatchObject({
    code: 'host_control_closed'
  });
  nonce.resolve('a'.repeat(64));
});

it('closing an unfinished handshake rejects every waiter without dispatching vault operations', async () => {
  const hello = deferred<void>();
  const operations: unknown[] = [];
  const options = await listener((_socket, message) => {
    operations.push(message.op);
    hello.resolve();
  });
  const transport = new SocketHostControlTransport({
    ...options,
    nonceReader: async () => 'a'.repeat(64)
  });
  const first = transport.request('vault.status', {}, 1000).catch((error) => error);
  await hello.promise;
  const second = transport.request('vault.list', {}, 1000).catch((error) => error);
  await transport.close();
  const results = await Promise.race([Promise.all([first, second]), delay(100).then(() => 'hung')]);
  expect(results).toEqual([
    expect.objectContaining({ code: 'host_control_closed' }),
    expect.objectContaining({ code: 'host_control_closed' })
  ]);
  expect(operations).toEqual(['hello']);
});

it('a stale socket close cannot clear a reconnected socket or its pending request', async () => {
  const sockets: Socket[] = [];
  const secondOperation = deferred<{ socket: Socket; message: Record<string, unknown> }>();
  connectionFactory.override = () => {
    const socket = new Socket();
    sockets.push(socket);
    vi.spyOn(socket, 'write').mockImplementation((chunk: string | Uint8Array) => {
      const message = JSON.parse(String(chunk)) as Record<string, unknown>;
      if (message.op !== 'hello' && sockets.length === 2)
        secondOperation.resolve({ socket, message });
      else
        queueMicrotask(() =>
          socket.emit(
            'data',
            `${JSON.stringify({ id: message.id, ok: true, result: message.op === 'hello' ? { protocol: 1 } : {} })}\n`
          )
        );
      return true;
    });
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  };
  const transport = new SocketHostControlTransport({
    socketPath: '/unused',
    handshakePath: '/unused',
    nonceReader: async () => 'a'.repeat(64)
  });
  cleanups.push(async () => {
    await transport.close();
    for (const socket of sockets) socket.destroy();
  });
  await transport.request('vault.status', {}, 1000);
  sockets[0]!.emit('error', new Error('old transport disconnected'));
  const next = transport.request('vault.status', {}, 1000);
  const pending = await secondOperation.promise;
  sockets[0]!.emit('close');
  pending.socket.emit(
    'data',
    `${JSON.stringify({ id: pending.message.id, ok: true, result: { state: 'available' } })}\n`
  );
  await expect(next).resolves.toEqual({ state: 'available' });
});

it('an incompatible handshake refuses all queued operations and keeps the channel closed', async () => {
  const hello = deferred<{ socket: Socket; message: Record<string, unknown> }>();
  const operations: unknown[] = [];
  const options = await listener((socket, message) => {
    operations.push(message.op);
    hello.resolve({ socket, message });
  });
  const transport = new SocketHostControlTransport({
    ...options,
    nonceReader: async () => 'a'.repeat(64)
  });
  cleanups.push(() => transport.close());
  const first = transport.request('vault.status', {}, 1000).catch((error) => error);
  const gate = await hello.promise;
  const second = transport.request('vault.list', {}, 1000).catch((error) => error);
  reply(gate.socket, gate.message, { protocol: 2 });
  expect(await Promise.all([first, second])).toEqual([
    expect.objectContaining({ code: 'host_control_protocol_error' }),
    expect.objectContaining({ code: 'host_control_protocol_error' })
  ]);
  await expect(transport.request('vault.get', {}, 1000)).rejects.toMatchObject({
    code: 'host_control_closed'
  });
  expect(operations).toEqual(['hello']);
});
