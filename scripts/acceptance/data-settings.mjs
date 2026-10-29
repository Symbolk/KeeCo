// Isolated settings/API/UI acceptance. Does not call or substitute any model.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';
import { allocateLoopbackPort } from '../../apps/desktop/dist/config-bootstrap.js';
const root = await mkdtemp(join(tmpdir(), 'keeco-data-settings-'));
const evidence = resolve(process.argv[2] ?? '.local/data-settings');
await mkdir(evidence, { recursive: true });
const report = { passed: false, cleaned: false, modelCalls: 0, checks: [] };
let host, closing;
const persist = () => writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
const close = () =>
  (closing ??= (async () => {
    await host?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    report.cleaned = true;
    await persist();
    console.log(JSON.stringify(report));
  })());
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
try {
  const port = await allocateLoopbackPort(),
    origin = `http://127.0.0.1:${port}`,
    cookieName = 'data_settings_' + randomBytes(6).toString('hex'),
    key = randomBytes(32);
  host = await startPersonalLocal(
    configSchema.parse({
      server: { port },
      identity: { mode: 'local-default', localOrigin: origin, cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      hostKey: {
        id: 'isolated-data-settings',
        state: async () => 'available',
        current: async () => ({ keyId: 'temporary', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  const login = await host.accounts.localDefault({
    ip: '127.0.0.1',
    userAgent: 'isolated-data-settings'
  });
  const headers = {
    host: `127.0.0.1:${port}`,
    origin,
    cookie: `${cookieName}=${login.login.token}`
  };
  const api = (method, url, payload) =>
    host.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  const first = await api('GET', '/api/v1/data/settings');
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json(), {
    embeddingModelId: null,
    revision: 0,
    models: [],
    status: 'unconfigured'
  });
  const saved = await api('POST', '/api/v1/data/settings', { embeddingModelId: null, revision: 0 });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal((await api('GET', '/api/v1/data/settings')).json().revision, 1);
  assert.equal(
    (await api('POST', '/api/v1/data/settings', { embeddingModelId: null, revision: 0 }))
      .statusCode,
    409
  );
  assert.equal(
    (await api('POST', '/api/v1/data/settings', { embeddingModelId: newEntityId(), revision: 1 }))
      .statusCode,
    400
  );
  const catalog = await api('GET', '/api/v1/session-plugins');
  assert.equal(catalog.statusCode, 200, catalog.body);
  report.checks.push(
    'unconfigured_state',
    'save_and_reload',
    'stale_revision_rejected',
    'unavailable_model_rejected'
  );
  report.passed = true;
  report.url = `${origin}/market/plugin?sourceId=keeco-data&id=keeco-data`;
  await persist();
  console.log(JSON.stringify({ ready: true, url: report.url, pid: process.pid, evidence }));
  if (process.argv.includes('--auto-close')) await close();
  else setTimeout(() => void close().then(() => process.exit(0)), 1200000);
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  await close();
  process.exitCode = 1;
}
