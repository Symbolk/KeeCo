import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import {
  assertDevelopmentPortAvailable,
  killDevelopmentProcess,
  spawnDevelopmentProcess,
  stopDevelopmentProcess
} from '../scripts/dev-process.js';

describe('development process lifecycle', () => {
  it('rejects an occupied port before starting development services', async () => {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const url = `http://127.0.0.1:${address.port}`;
    try {
      await expect(assertDevelopmentPortAvailable(url)).rejects.toThrow('EADDRINUSE');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await expect(assertDevelopmentPortAvailable(url)).resolves.toBeUndefined();
  });

  it('checks available and occupied IPv6 loopback ports', async () => {
    const server = createServer();
    server.listen(0, '::1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    const url = `http://[::1]:${address.port}`;
    try {
      await expect(assertDevelopmentPortAvailable(url)).rejects.toThrow('EADDRINUSE');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await expect(assertDevelopmentPortAvailable(url)).resolves.toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')(
    'escalates after the wrapper exits while a grandchild ignores SIGTERM',
    async () => {
      const serverCode = `
        process.on('SIGTERM', () => {});
        require('node:net').createServer().listen(0, '127.0.0.1', function () {
          console.log(this.address().port);
        });
      `;
      const wrapper = spawnDevelopmentProcess(
        process.execPath,
        [
          '-e',
          `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(serverCode)}], { stdio: 'inherit' });`
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const exited = once(wrapper, 'exit');
      const lines = createInterface({ input: wrapper.stdout! });
      try {
        const [line] = await once(lines, 'line');
        const url = `http://127.0.0.1:${Number(line)}`;
        stopDevelopmentProcess(wrapper, 500);
        await exited;
        await expect(assertDevelopmentPortAvailable(url)).rejects.toThrow('EADDRINUSE');
        await expect
          .poll(async () => {
            try {
              await assertDevelopmentPortAvailable(url);
              return true;
            } catch {
              return false;
            }
          })
          .toBe(true);
      } finally {
        killDevelopmentProcess(wrapper, 'SIGKILL');
        lines.close();
      }
    }
  );

  it.skipIf(process.platform === 'win32')(
    'kills a server grandchild even after its npm-like wrapper has exited',
    async () => {
      const serverCode = `
        require('node:net').createServer().listen(0, '127.0.0.1', function () {
          console.log(this.address().port);
        });
      `;
      const wrapper = spawnDevelopmentProcess(
        process.execPath,
        [
          '-e',
          `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(serverCode)}], { stdio: 'inherit' }); process.exit(0);`
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const exited = once(wrapper, 'exit');
      const lines = createInterface({ input: wrapper.stdout! });
      try {
        const [line] = await once(lines, 'line');
        const url = `http://127.0.0.1:${Number(line)}`;
        await exited;
        await expect(assertDevelopmentPortAvailable(url)).rejects.toThrow('EADDRINUSE');
        killDevelopmentProcess(wrapper, 'SIGTERM');
        await expect
          .poll(async () => {
            try {
              await assertDevelopmentPortAvailable(url);
              return true;
            } catch {
              return false;
            }
          })
          .toBe(true);
      } finally {
        killDevelopmentProcess(wrapper, 'SIGKILL');
        lines.close();
      }
    }
  );
});
