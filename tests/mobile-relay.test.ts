import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { PeerRelayHub } from '@keeco/connections';
import { mobileRelaySocketFactory } from '../apps/mobile/host/mobile-relay.js';
import type { TrustedSocketFacility } from '../apps/mobile/src/trusted-socket.js';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.useRealTimers();
});

it('delivers text and binary frames in wire order before a batched close', async () => {
  vi.useFakeTimers();
  const frames = [
    { kind: 'ready', protocol: 'keeco.device-relay.v4' },
    { kind: 'message', binary: true, data: Buffer.from('first').toString('base64') },
    { kind: 'message', binary: false, data: 'last' },
    { kind: 'closed' }
  ];
  const facility: TrustedSocketFacility = {
    call(operation) {
      return JSON.stringify({
        value: operation === 'open' ? 1 : operation === 'poll' ? frames.splice(0) : null
      });
    }
  };
  const socket = mobileRelaySocketFactory(facility).connect(
    new URL('wss://relay.example.test'),
    [],
    {}
  );
  cleanup.push(() => socket.terminate());
  const received: unknown[] = [];
  socket.on('message', (data, binary) =>
    received.push([binary ? Buffer.from(data as Uint8Array).toString() : data, binary])
  );
  socket.once('close', () => received.push('closed'));
  await vi.advanceTimersByTimeAsync(1);
  expect(received).toEqual([['first', true], ['last', false], 'closed']);
});

it('tracks pending byte writes until native acknowledgement', async () => {
  vi.useFakeTimers();
  const events: Record<string, unknown>[] = [{ kind: 'ready' }];
  const facility: TrustedSocketFacility = {
    call(operation, payload) {
      const input = JSON.parse(payload);
      if (operation === 'send') events.push({ kind: 'written', writeId: input.writeId });
      return JSON.stringify({
        value: operation === 'open' ? 1 : operation === 'poll' ? events.splice(0) : null
      });
    }
  };
  const socket = mobileRelaySocketFactory(facility).connect(
    new URL('wss://relay.example.test'),
    [],
    {}
  );
  cleanup.push(() => socket.terminate());
  await vi.advanceTimersByTimeAsync(1);
  socket.send('字');
  expect(socket.bufferedAmount).toBe(3);
  await vi.advanceTimersByTimeAsync(20);
  expect(socket.bufferedAmount).toBe(0);
});

/** In-process bridge: native socket facility semantics over a real ws server.
 * Frames cross as text (JSON control) or base64 binary, as on the device. */
function nativeSockets() {
  const opened: Array<{ protocols: string[]; headers: Record<string, string> }> = [];
  let sequence = 0;
  const jobs = new Map<
    number,
    {
      socket: WebSocket;
      events: Array<Record<string, unknown>>;
      writes: Map<number, () => void>;
      terminal: boolean;
    }
  >();
  const facility: TrustedSocketFacility = {
    call(operation, json) {
      const payload = JSON.parse(json) as Record<string, unknown>;
      if (operation === 'open') {
        const id = ++sequence;
        const url = String(payload['url']);
        const socket = new WebSocket(url, (payload['protocols'] as string[]) ?? [], {
          headers: (payload['headers'] as Record<string, string>) ?? {}
        });
        opened.push({
          protocols: (payload['protocols'] as string[]) ?? [],
          headers: (payload['headers'] as Record<string, string>) ?? {}
        });
        const job = {
          socket,
          events: [] as Array<Record<string, unknown>>,
          writes: new Map(),
          terminal: false
        };
        jobs.set(id, job);
        socket.on('open', () => job.events.push({ kind: 'ready', protocol: socket.protocol }));
        socket.on('message', (data, binary) =>
          job.events.push({
            kind: 'message',
            binary,
            data: binary ? Buffer.from(data as Buffer).toString('base64') : data.toString()
          })
        );
        socket.on('close', () => {
          job.events.push({ kind: 'closed' });
          job.terminal = true;
        });
        socket.on('error', () => job.events.push({ kind: 'error', code: 'network' }));
        return JSON.stringify({ value: id });
      }
      const id = Number(payload['id']);
      const job = jobs.get(id);
      if (operation === 'close') {
        job?.socket.close();
        return JSON.stringify({ value: null });
      }
      if (!job) return JSON.stringify({ error: 'closed' });
      if (operation === 'poll') {
        for (const acknowledge of job.writes.values()) acknowledge();
        job.writes.clear();
        const drained = job.events.splice(0, 16);
        return JSON.stringify({ value: drained });
      }
      if (operation === 'send') {
        const writeId = Number(payload['writeId']);
        const binary = payload['binary'] === true;
        const data = String(payload['data']);
        job.socket.send(binary ? Buffer.from(data, 'base64') : data);
        job.writes.set(writeId, () => job.events.push({ kind: 'written', writeId }));
        return JSON.stringify({ value: null });
      }
      return JSON.stringify({ error: 'invalid' });
    }
  };
  return { facility, opened };
}

it('runs the relay client over the facility-backed socket factory against a real hub', async () => {
  const instanceId = newEntityId();
  const hub = new PeerRelayHub(
    ['stun:stun.example.test:3478'],
    [{ urls: 'turn:turn.example.test:3478', username: 'relay', credential: 'secret' }]
  );
  const server = createServer();
  const wss = new WebSocketServer({
    server,
    maxPayload: 65536,
    perMessageDeflate: false,
    handleProtocols: (protocols) =>
      protocols.has('keeco.device-relay.v4')
        ? 'keeco.device-relay.v4'
        : protocols.has('keeco.device-relay.v3')
          ? 'keeco.device-relay.v3'
          : false
  });
  const deviceId = newEntityId();
  wss.on('connection', (socket, req) => {
    if (req.headers.authorization !== 'Bearer key') {
      socket.terminate();
      return;
    }
    hub.control(socket, { instanceId, deviceId }, async () => true);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    hub.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const port = (server.address() as { port: number }).port;
  const native = nativeSockets();
  const factory = mobileRelaySocketFactory(native.facility);
  const client = new (await import('@keeco/connections')).PeerRelayClient(
    {
      baseUrl: `http://127.0.0.1:${port}`,
      instanceId,
      deviceId,
      credential: async () => 'key'
    },
    async () => {},
    factory
  );
  cleanup.push(() => client.close());
  // The pump is timer based; wait for start to settle.
  await new Promise((resolve) => setTimeout(resolve, 100));
  await client.start();
  expect(client.controlSupported).toBe(true);
  expect(client.stunServers).toEqual(['stun:stun.example.test:3478']);
  expect(client.iceServers).toEqual([
    { urls: 'stun:stun.example.test:3478' },
    { urls: 'turn:turn.example.test:3478', username: 'relay', credential: 'secret' }
  ]);
  // The facility saw the v4 subprotocol offer and the bearer credential header.
  expect(native.opened[0]!.protocols).toContain('keeco.device-relay.v4');
  expect(native.opened[0]!.headers['authorization']).toBe('Bearer key');
}, 15000);
