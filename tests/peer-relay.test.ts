import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  PeerRelayHub,
  PeerRelayClient,
  PEER_RELAY_PROTOCOL,
  generatePeerCertificate,
  openPeerTlsListener,
  peerTlsRequest
} from '@keeco/connections';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('relays pinned TLS bytes over outbound WebSockets, rejects wrong endpoint and closes revoked credentials', async () => {
  const instanceId = newEntityId();
  const a = { cloud: newEntityId(), ...(await generatePeerCertificate(newEntityId())) };
  const b = { cloud: newEntityId(), ...(await generatePeerCertificate(newEntityId())) };
  const wrong = await generatePeerCertificate(newEntityId());
  let authorized = true;
  const hub = new PeerRelayHub();
  const server = createServer();
  const wss = new WebSocketServer({ server, maxPayload: 65536, perMessageDeflate: false });
  const packets: string[] = [];
  wss.on('connection', (ws, req) => {
    const key = req.headers.authorization;
    const deviceId = key === 'Bearer a' ? a.cloud : key === 'Bearer b' ? b.cloud : null;
    if (!deviceId || !authorized) {
      ws.terminate();
      return;
    }
    const principal = { instanceId, deviceId };
    if (req.url === '/api/v1/device-relay') hub.control(ws, principal, async () => authorized);
    else {
      hub.channel(ws, req.url!.split('/').at(-1)!, principal, async () => authorized);
      ws.on('message', (data) => packets.push(data.toString()));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    hub.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const target = await openPeerTlsListener({
    device: { ...b, ownerId: newEntityId(), label: 'target' },
    privateKey: b.privateKey,
    address: '127.0.0.1',
    port: 0,
    handle: async (_path, body, peer) => {
      expect(peer.fingerprint).toBe(a.fingerprint);
      return { body, result: 'private-response-material' };
    }
  });
  cleanup.push(() => target.close());
  const source = new PeerRelayClient(
    { baseUrl, deviceId: a.cloud, instanceId, credential: async () => 'a' },
    async () => {}
  );
  const recipient = new PeerRelayClient(
    { baseUrl, deviceId: b.cloud, instanceId, credential: async () => 'b' },
    async (deviceId, open) => {
      if (deviceId === a.cloud) target.accept(await open());
    }
  );
  cleanup.push(
    () => source.close(),
    () => recipient.close()
  );
  await Promise.all([source.start(), recipient.start()]);
  const socket = await source.connect(b.cloud);
  const result = await peerTlsRequest({
    endpoint: 'https://127.0.0.1:1',
    socket,
    certificate: a.certificate,
    privateKey: a.privateKey,
    peerCertificate: b.certificate,
    path: '/v1/hello',
    body: { private: 'private-request-material' }
  });
  expect(result).toEqual({
    body: { private: 'private-request-material' },
    result: 'private-response-material'
  });
  expect(packets.join('')).not.toContain('private-request-material');
  expect(packets.join('')).not.toContain('private-response-material');
  const badSocket = await source.connect(b.cloud);
  await expect(
    peerTlsRequest({
      endpoint: 'https://127.0.0.1:1',
      socket: badSocket,
      certificate: a.certificate,
      privateKey: a.privateKey,
      peerCertificate: wrong.certificate,
      path: '/v1/hello',
      body: {}
    })
  ).rejects.toThrow('peer_tls_identity_failed');
  badSocket.destroy();
  authorized = false;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await expect(source.connect(b.cloud)).rejects.toThrow();
  expect(PEER_RELAY_PROTOCOL).toBe('keeco.device-relay.v1');
}, 15000);

it('keeps legacy relay sessions usable but refuses remote bootstrap without negotiated support', async () => {
  const instanceId = newEntityId(),
    deviceId = newEntityId();
  const hub = new PeerRelayHub();
  const server = createServer();
  const wss = new WebSocketServer({ server, handleProtocols: () => PEER_RELAY_PROTOCOL });
  wss.on('connection', (socket) => hub.control(socket, { instanceId, deviceId }, async () => true));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new PeerRelayClient(
    {
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      instanceId,
      deviceId,
      credential: async () => 'legacy'
    },
    async () => {}
  );
  cleanup.push(async () => {
    client.close();
    hub.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await client.start();
  expect(client.bootstrapSupported).toBe(false);
  await expect(
    client.connect(newEntityId(), { invitationId: newEntityId(), ticket: 'a'.repeat(43) })
  ).rejects.toThrow('peer_remote_upgrade_required');
});

it('recovers after a rejected control connection without moving its retry deadline on every poll', async () => {
  const instanceId = newEntityId(),
    deviceId = newEntityId();
  let allowed = false;
  const hub = new PeerRelayHub(),
    server = createServer();
  const ws = new WebSocketServer({ server });
  ws.on('connection', (socket) => {
    if (!allowed) socket.terminate();
    else hub.control(socket, { instanceId, deviceId }, async () => true);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new PeerRelayClient(
    {
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      instanceId,
      deviceId,
      credential: async () => 'isolated'
    },
    async () => {}
  );
  try {
    await expect(client.start()).rejects.toThrow();
    allowed = true;
    await expect
      .poll(
        async () => {
          try {
            await client.start();
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 3000, interval: 50 }
      )
      .toBe(true);
  } finally {
    client.close();
    hub.close();
    ws.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('does not open a socket after disposal while a credential lookup is pending', async () => {
  let release!: (key: string) => void;
  const credential = new Promise<string>((resolve) => {
    release = resolve;
  });
  let connections = 0;
  const server = createServer(),
    ws = new WebSocketServer({ server });
  ws.on('connection', (socket) => {
    connections++;
    socket.terminate();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const client = new PeerRelayClient(
    {
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      instanceId: newEntityId(),
      deviceId: newEntityId(),
      credential: () => credential
    },
    async () => {}
  );
  try {
    const pending = client.start();
    client.close();
    release('isolated');
    await expect(pending).rejects.toThrow('peer_relay_closed');
    expect(connections).toBe(0);
  } finally {
    ws.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
