// Login-device UI acceptance: isolated TEST database, attachments and cookies.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';
const schema = 'devices_browser_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-devices-browser-'));
const staticUi = process.env.KEECO_DEVICES_ACCEPTANCE_UI;
let pool, app, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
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
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
for (const event of ['uncaughtException', 'unhandledRejection'])
  process.once(event, (error) => {
    console.error(
      'Isolated browser acceptance interrupted:',
      error instanceof Error ? error.message : String(error)
    );
    void close().finally(() => process.exit(1));
  });
try {
  const base = await loadConfig('.local/test-database.yaml');
  if (!base.database) throw Error('Independent test database required');
  const database = { ...base.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  app = (
    await buildApp(
      configSchema.parse({
        database,
        server: { host: '127.0.0.1', port: 4326 },
        artifacts: { directory },
        identity: { cookieName: 'keeco_' + schema },
        ...(staticUi ? {} : { dev: { ui: { upstream: 'http://127.0.0.1:5173' } } }),
        secrets: { masterKey: randomBytes(32).toString('base64') },
        logging: { level: 'silent' }
      }),
      staticUi ? { uiDirectory: resolve(staticUi) } : {}
    )
  ).app;
  const email = 'devices-browser@example.test',
    password = 'Devices-isolated-123';
  const agents = [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'
  ];
  let first;
  for (let i = 0; i < agents.length; i++) {
    const response = await app.inject({
      method: 'POST',
      url: i === 0 ? '/api/v1/auth/register' : '/api/v1/auth/login',
      headers: { 'user-agent': agents[i] },
      remoteAddress: `192.0.2.${20 + i}`,
      payload: { email, password, ...(i === 0 ? { displayName: '林可' } : {}) }
    });
    if (response.statusCode >= 300) throw Error(response.body);
    if (i === 0) first = response.headers['set-cookie'].map((v) => v.split(';')[0]).join('; ');
  }
  const devices = (
    await app.inject({ url: '/api/v1/account/devices', headers: { cookie: first } })
  ).json().data;
  const blocked = await app.inject({
    method: 'POST',
    url: `/api/v1/account/devices/${devices.find((d) => d.platform === 'Windows').id}`,
    headers: { cookie: first },
    payload: { action: 'block' }
  });
  if (blocked.statusCode !== 200) throw Error(blocked.body);
  await app.listen({ host: '127.0.0.1', port: 4326 });
  console.log(
    JSON.stringify({
      url: 'http://127.0.0.1:4326/profile/devices',
      email,
      password,
      schema,
      cleanup: 'SIGINT/SIGTERM removes schema and attachments'
    })
  );
} catch (error) {
  await close();
  throw error;
}
