import { expect, it, vi } from 'vitest';
import { mkdir, chmod, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { HostControlServer } from '../apps/desktop/src/host-control.js';

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  chmod: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
  rm: vi.fn(async () => undefined)
}));
vi.mock('node:net', async () => {
  const { EventEmitter } = await import('node:events');
  class PipeServer extends EventEmitter {
    listen = vi.fn(() => this.emit('listening'));
    close(callback: () => void) {
      callback();
    }
  }
  return { createServer: vi.fn(() => new PipeServer()) };
});

it('treats a Windows named pipe as a kernel endpoint while retaining the nonce file boundary', async () => {
  const socketPath = '\\\\.\\pipe\\keeco-desktop-isolated';
  const noncePath = '/isolated/run/host-control.nonce';
  const server = await HostControlServer.start({
    socketPath,
    noncePath,
    platform: 'win32',
    vault: {
      async status() {
        return { state: 'unavailable', backend: 'unavailable', keyCount: 0, reason: null };
      },
      async list() {
        return [];
      },
      async get() {
        throw new Error('unexpected key read');
      },
      async put() {
        throw new Error('unexpected key write');
      },
      async remove() {
        throw new Error('unexpected key removal');
      }
    },
    files: { resolve: () => null },
    hostInfo: { appVersion: 'test', platform: 'win32', arch: 'x64', packaged: false, protocol: 1 },
    log() {}
  });
  expect(mkdir).toHaveBeenCalledTimes(1);
  expect(mkdir).toHaveBeenCalledWith('/isolated/run', { recursive: true, mode: 0o700 });
  expect(chmod).toHaveBeenCalledTimes(1);
  expect(chmod).toHaveBeenCalledWith(noncePath, 0o600);
  expect(vi.mocked(createServer).mock.results[0]!.value.listen).toHaveBeenCalledWith(socketPath);
  await server.close();
  expect(rm).toHaveBeenCalledTimes(1);
  expect(rm).toHaveBeenCalledWith(noncePath, { force: true });
});
