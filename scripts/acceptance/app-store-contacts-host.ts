/** Disposable real host for contact browser acceptance. No model or external calls. */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';

const evidence = resolve(process.argv[2] ?? '.local/app-store-c04-browser');
const root = await mkdtemp(join(tmpdir(), 'keeco-contacts-browser-'));
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
const port = (socket.address() as { port: number }).port;
await new Promise<void>((done) => socket.close(() => done()));
const origin = `http://127.0.0.1:${port}`;
const key = randomBytes(32);
let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await host?.close();
  await rm(root, { recursive: true, force: true });
  await writeFile(
    join(evidence, 'cleanup.json'),
    JSON.stringify({ cleaned: true, isolated: true, modelCalls: 0 })
  );
}
try {
  host = await startPersonalLocal(
    configSchema.parse({
      server: { host: '127.0.0.1', port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `contacts_c04_${process.pid}`
      },
      personal: {
        dataRoot: join(root, 'data'),
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: process.argv[3] ?? 'http://127.0.0.1:5173' } }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'terminal'),
      hostKey: {
        id: 'contacts-browser',
        state: async () => 'available',
        current: async () => ({ keyId: 'contacts-browser', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const handlers = host.app.server.listeners('request');
  host.app.server.removeAllListeners('request');
  host.app.server.on('request', async (request, response) => {
    let faults: string[] = [];
    try {
      faults = JSON.parse(await readFile(join(evidence, 'faults.json'), 'utf8')) as string[];
    } catch {
      /* No fault selected. */
    }
    const path = new URL(request.url ?? '/', origin).pathname;
    if (path.startsWith('/api/v1/personal-contacts') && faults.includes(request.method ?? '')) {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          error: { code: 'isolated_transport_unavailable', message: '保存暂不可用，请重试。' }
        })
      );
      return;
    }
    for (const handler of handlers) handler.call(host!.app.server, request, response);
  });
  await writeFile(
    join(evidence, 'host.json'),
    JSON.stringify({ origin, root, pid: process.pid, isolated: true, modelCalls: 0 })
  );
  console.log(JSON.stringify({ origin, evidence }));
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => void close().then(() => process.exit(0)));
} catch (error) {
  await close();
  throw error;
}
