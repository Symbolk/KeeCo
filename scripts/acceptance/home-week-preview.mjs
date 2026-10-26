// Disposable homepage UI preview; no real provider or native-client operations.
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-home-week-'));
const evidence = resolve('.local/home-week-acceptance');
const port = 24324,
  origin = `http://127.0.0.1:${port}`;
const cookieName = `isolated_home_week_${process.pid}`;
let runtime,
  stopping = false,
  failed = false;
async function close() {
  if (stopping) return;
  stopping = true;
  await runtime?.close();
  await rm(root, { recursive: true, force: true });
  await writeFile(join(evidence, 'cleanup.json'), JSON.stringify({ cleaned: true }));
  process.exit(failed ? 1 : 0);
}
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
await mkdir(evidence, { recursive: true });
try {
  const key = randomBytes(32);
  runtime = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } }
    }),
    {
      hostKey: {
        id: 'isolated-home-week',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated-home-week', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const bootstrap = await runtime.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-home-week'
  });
  const headers = {
    host: `127.0.0.1:${port}`,
    origin,
    cookie: `${cookieName}=${bootstrap.login.token}`
  };
  async function post(url, payload) {
    const r = await runtime.app.inject({ method: 'POST', url, headers, payload });
    if (r.statusCode !== 200) throw new Error(`${url}: ${r.statusCode} ${r.body}`);
    return r.json();
  }
  for (const [provider, title, offset] of [
    ['feishu', '产品进展讨论', 1],
    ['tencent-meeting', '端侧 AI 周会', 3],
    ['feishu', '下周设计评审', 8]
  ]) {
    const { source } = await post('/api/v1/meeting-agenda', {
      action: 'create-source',
      provider,
      label: provider === 'feishu' ? '飞书隔离验收' : '腾讯隔离验收'
    });
    const start = new Date();
    start.setDate(start.getDate() + offset);
    start.setHours(10, 0, 0, 0);
    await post('/api/v1/meeting-agenda', {
      action: 'import',
      sourceId: source.id,
      event: {
        externalId: `week-${offset}`,
        title,
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3600000).toISOString(),
        revisionAt: new Date().toISOString()
      }
    });
  }
  for (const [index, title] of ['整理项目进展', '复核研发任务清单'].entries())
    await post('/api/v1/personal-todos', { title, commandKey: `home-week-${index}` });
  console.log(JSON.stringify({ ready: true, origin, pid: process.pid }));
} catch (error) {
  failed = true;
  console.error(String(error));
  await close();
}
