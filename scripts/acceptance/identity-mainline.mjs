// Current-workspace HTTP/browser acceptance. Never reads config/local.yaml.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId, isEntityId } from '@keeco/ids';
import { buildApp } from '../../apps/api/dist/app.js';

const loaded = await loadConfig('.local/test-database.yaml');
assert.ok(loaded.database, 'Independent TEST database required');
const schema = `identity_browser_${randomBytes(8).toString('hex')}`;
const database = { ...loaded.database, schema };
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-identity-browser-'));
const cookieName = `test_${schema}`;
const port = 4326;
const origin = `http://127.0.0.1:${port}`;
const pool = createPool(database, () => {});
const report = { schema, origin, checks: [], cleaned: false };
let app, closing;
const save = () =>
  writeFileSync('.local/identity-mainline-http.json', JSON.stringify(report, null, 2) + '\n', {
    mode: 0o600
  });
const check = (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      await app?.close();
    } finally {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        report.cleaned = true;
      } finally {
        await pool.end();
        rmSync(directory, { recursive: true, force: true });
        save();
      }
    }
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
try {
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database,
    artifacts: { directory },
    server: { host: '127.0.0.1', port },
    identity: { mode: 'local-default', localOrigin: origin, cookieName },
    runtime: { tenantId: newEntityId() },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  const start = async () => {
    app = (await buildApp(config)).app;
    await app.listen({ host: '127.0.0.1', port });
  };
  await start();
  const boot = () =>
    fetch(`${origin}/api/v1/auth/local-default`, {
      method: 'POST',
      headers: { origin, 'x-keeco-local-bootstrap': '1', 'content-type': 'application/json' },
      body: '{}'
    });
  const first = await boot();
  assert.equal(first.status, 200);
  const cookie = first.headers
    .getSetCookie()
    .find((v) => v.startsWith(`${cookieName}=`))
    .split(';')[0];
  const accountId = (await first.json()).accountId;
  assert.ok(isEntityId(accountId));
  const me = await (await fetch(`${origin}/api/v1/me`, { headers: { cookie } })).json();
  assert.equal(me.displayName, 'default');
  assert.equal(me.accountId, accountId);
  check('automatic_default_uuid_v7_without_registration');
  const created = await fetch(`${origin}/api/v1/projects`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '本地账号验收项目', commandKey: 'identity-browser-project' })
  });
  assert.equal(created.status, 200);
  const project = (await created.json()).project;
  await app.close();
  await start();
  assert.equal((await (await boot()).json()).accountId, accountId);
  assert.equal(
    (await fetch(`${origin}/api/v1/projects/${project.id}`, { headers: { cookie } })).status,
    200
  );
  check('restart_preserves_account_session_and_project');
  assert.equal((await fetch(`${origin}/api/v1/me`)).status, 401);
  assert.equal(
    (
      await fetch(`${origin}/api/v1/auth/local-default`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'x-keeco-local-bootstrap': '1' }
      })
    ).status,
    403
  );
  assert.equal(
    (
      await fetch(`${origin}/api/v1/auth/local-default`, {
        method: 'POST',
        headers: { origin, 'x-keeco-local-bootstrap': '1', 'x-forwarded-for': '203.0.113.1' }
      })
    ).status,
    403
  );
  check('unauthenticated_cross_origin_and_remote_forwarding_rejected');
  assert.equal((await pool.query('SELECT count(*)::int n FROM identity_accounts')).rows[0].n, 1);
  assert.equal(
    (await pool.query("SELECT count(*)::int n FROM identity_tenants WHERE kind='organization'"))
      .rows[0].n,
    0
  );
  check('one_personal_account_without_enterprise');
  report.accountId = accountId;
  report.projectId = project.id;
  save();
  if (process.argv.includes('--browser')) {
    console.log(`BROWSER ${origin}/ (SIGINT cleans the isolated schema, attachments and server)`);
    await new Promise(() => {});
  }
} finally {
  await close();
}
