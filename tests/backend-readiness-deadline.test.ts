import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { BackendSupervisor } from '../apps/desktop/src/backend-supervisor.js';

it.each([true, false])(
  'checks readiness after a polling delay crosses the deadline (ready=%s)',
  async (ready) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-readiness-'));
    const now = Date.now.bind(Date);
    let elapsed = 0;
    let probes = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + elapsed);
    const server = createServer((_request, response) => {
      probes += 1;
      // Model a host that resumes after its deadline while the backend has
      // become ready. The first unsuccessful probe must not be its last.
      elapsed = 60_000;
      response.writeHead(probes > 1 && ready ? 200 : 503);
      response.end(JSON.stringify({ ready }));
    });
    let supervisor: BackendSupervisor | undefined;
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing_test_port');
      const entry = join(root, 'backend.mjs');
      await writeFile(entry, 'setInterval(() => {}, 1000);\n');
      supervisor = new BackendSupervisor({
        nodeBinary: process.execPath,
        entry,
        args: [],
        cwd: root,
        env: {},
        port: address.port,
        logFile: join(root, 'backend.log'),
        startupTimeoutMs: 30_000,
        drainTimeoutMs: 100,
        maxRestarts: 0
      });
      if (ready) {
        await supervisor.start();
        expect(supervisor.snapshot().phase).toBe('ready');
      } else {
        await expect(supervisor.start()).rejects.toThrow('backend_start_timeout');
        expect(supervisor.snapshot().phase).toBe('failed');
      }
      expect(probes).toBe(2);
    } finally {
      clock.mockRestore();
      await supervisor?.drain();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }
);
