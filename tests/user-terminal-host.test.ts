import { it, expect } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HostControlServer } from '../apps/desktop/src/host-control.js';
import { HostKeyProvider, SocketHostControlTransport } from '../apps/api/src/host-key-provider.js';

it.skipIf(process.platform === 'win32').each([false, true])(
  'negotiates user-terminal capability %s through the private authenticated socket',
  async (enabled) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-terminal-channel-'));
    const socketPath = join(root, 'host.sock'),
      handshakePath = join(root, 'nonce');
    const options: Parameters<typeof HostControlServer.start>[0] = {
      socketPath,
      noncePath: handshakePath,
      platform: process.platform,
      log: () => {},
      files: { resolve: () => null },
      vault: {
        status: async () => ({ state: 'unavailable', backend: 'test', keyCount: 0, reason: null }),
        list: async () => [],
        get: async () => {
          throw Error('unused');
        },
        put: async () => {},
        remove: async () => {}
      },
      hostInfo: {
        appVersion: 'test',
        platform: process.platform,
        arch: process.arch,
        packaged: false,
        protocol: 1,
        ...(enabled ? { userTerminals: true } : {})
      }
    };
    const server = await HostControlServer.start(options);
    const transport = new SocketHostControlTransport({ socketPath, handshakePath });
    const provider = new HostKeyProvider({ transport });
    try {
      const nonce = await readFile(handshakePath, 'utf8');
      await expect(HostControlServer.start(options)).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(await readFile(handshakePath, 'utf8')).toBe(nonce);
      expect(await provider.userTerminalsAvailable()).toBe(enabled);
      await expect(
        transport.request('terminal.spawn', { command: 'unused' }, 1000)
      ).rejects.toThrow();
    } finally {
      await provider.close();
      await server.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
