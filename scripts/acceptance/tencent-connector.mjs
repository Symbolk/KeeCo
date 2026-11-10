// Isolated connector/UI acceptance; fake CLI process, real connection, credential receipt and agenda stores.
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-tencent-connector-'));
const evidence = resolve('.local/tencent-connector-acceptance');
let runtime,
  stopping = false,
  failRead = false;
const report = { cleaned: false, protocolFixture: true, realProvider: false };
async function close() {
  if (stopping) return;
  stopping = true;
  await runtime?.close();
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  await writeFile(join(evidence, 'cleanup.json'), JSON.stringify(report, null, 2));
  process.exit(report.error ? 1 : 0);
}
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
try {
  await mkdir(evidence, { recursive: true });
  const key = randomBytes(32),
    start = Date.now() + 3600000;
  runtime = await startPersonalLocal(
    configSchema.parse({
      server: { port: 24321 },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1:24321',
        cookieName: 'isolated_tencent_connector_final'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      agendaTencentCliDriver: {
        available: true,
        login: async () => {},
        identity: async () => ({ openId: 'isolated_provider', label: '隔离验收账号' }),
        read: async () => {
          if (failRead) throw new Error('隔离验收：会议查询失败，请重试');
          return {
            events: [
              {
                externalId: 'isolated-meeting',
                title: '腾讯连接器验收会议',
                text: 'https://meeting.tencent.com/s/isolated',
                allDay: false,
                startsAt: new Date(start).toISOString(),
                endsAt: new Date(start + 900000).toISOString(),
                status: 'scheduled',
                revisionAt: new Date().toISOString()
              }
            ],
            cancelledIds: []
          };
        },
        remove: async () => {}
      },
      hostKey: {
        id: 'isolated-tencent',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-tencent', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  // Signals only affect this disposable process; no debug HTTP route is installed.
  process.on('SIGUSR1', () => {
    failRead = true;
  });
  process.on('SIGUSR2', () => {
    failRead = false;
  });
  console.log(JSON.stringify({ ready: true, origin: 'http://127.0.0.1:24321', pid: process.pid }));
} catch (error) {
  report.error = String(error);
  await close();
}
