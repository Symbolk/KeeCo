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
    device: { ...b, accountId: newEntityId(), label: 'target' },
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
  ).rejects.toThrow('peer_tls_connection_failed');
  badSocket.destroy();
  authorized = false;
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await expect(source.connect(b.cloud)).rejects.toThrow();
  expect(PEER_RELAY_PROTOCOL).toBe('keeco.device-relay.v1');
}, 15000);
