import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect, type Socket, type AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { createUpgradeBridge } from '../apps/api/src/devUi.js';

it('cancels a pending upstream upgrade when the browser leaves before the handshake', async () => {
  const peers = new Set<Socket>();
  const upstream = createServer();
  upstream.on('connection', (socket) => {
    peers.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => peers.delete(socket));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const bridge = createUpgradeBridge(
    new URL(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`)
  );
  const gateway = createServer();
  gateway.on('upgrade', (request, socket, head) => bridge.handle(request, socket, head));
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  const browser = connect((gateway.address() as AddressInfo).port, '127.0.0.1');
  browser.on('error', () => {});
  try {
    const arrived = once(upstream, 'upgrade');
    browser.write(
      'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'
    );
    const [, peer] = (await arrived) as [unknown, Socket];
    let ended = false;
    peer.once('end', () => {
      ended = true;
    });
    peer.resume();
    browser.destroy();
    await expect.poll(() => ended, { timeout: 1_000 }).toBe(true);
  } finally {
    browser.destroy();
    await bridge.close();
    for (const peer of peers) peer.destroy();
    await Promise.all([
      new Promise<void>((resolve) => upstream.close(() => resolve())),
      new Promise<void>((resolve) => gateway.close(() => resolve()))
    ]);
  }
});
