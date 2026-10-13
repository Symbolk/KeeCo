// Isolated personal-account UI acceptance. SIGINT/SIGTERM always clean up.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';
const schema = 'defaults_browser_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-defaults-browser-'));
const origin = 'http://127.0.0.1:4328';
let pool, app, closing;
async function close() {
  return (closing ??= (async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        rmSync(directory, { recursive: true, force: true });
      }
    }
  })());
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
for (const event of ['uncaughtException', 'unhandledRejection'])
  process.once(event, (error) => {
    console.error(error instanceof Error ? error.message : String(error));
    void close().finally(() => process.exit(1));
  });
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw Error('Independent TEST database required');
  const database = { ...loaded.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database,
    artifacts: { directory },
    identity: { mode: 'local-default', localOrigin: origin, cookieName: 'test_' + schema },
    runtime: { tenantId: newEntityId() },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  app = (await buildApp(config)).app;
  const boot = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/local-default',
    headers: { host: '127.0.0.1:4328', origin, 'x-keeco-local-bootstrap': '1' },
    payload: {}
  });
  if (boot.statusCode !== 200) throw Error(boot.body);
  const raw = boot.headers['set-cookie'];
  const headers = {
    host: '127.0.0.1:4328',
    cookie: (Array.isArray(raw) ? raw : [raw]).map((value) => value.split(';')[0]).join('; ')
  };
  async function post(url, payload) {
    const r = await app.inject({ method: 'POST', url, headers, payload });
    if (r.statusCode >= 300) throw Error(r.body);
    return r.json();
  }
  const provider = (
    await post('/api/v1/model-providers?scope=own', {
      providerKey: 'isolated-models',
      name: '隔离验收',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'isolated-secret'
    })
  ).data;
  const models = [];
  for (const [modelId, displayName] of [
    ['first', '验收模型甲'],
    ['second', '验收模型乙']
  ])
    models.push(
      (
        await post('/api/v1/models?scope=own', {
          providerId: provider.id,
          modelId,
          upstreamModelId: modelId,
          displayName,
          protocol: 'openai.chat'
        })
      ).data
    );
  await post('/api/self/v1/models/default', { defaultModelId: models[0].id });
  await app.listen({ host: '127.0.0.1', port: 4328 });
  console.log(
    JSON.stringify({
      url: origin,
      models: models.map((m) => ({ id: m.id, name: m.displayName })),
      schema,
      cleanup: 'SIGINT/SIGTERM'
    })
  );
} catch (error) {
  await close();
  throw error;
}
