// UI inspection only: real current API, independent TEST schema, no model calls.
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadConfig, configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';
import { builtinModules } from '@keeco/plugins/builtin';
const test = await loadConfig('.local/test-database.yaml');
if (!test.database) throw Error('Independent TEST database required');
const daily = existsSync('config/local.yaml') ? await loadConfig('config/local.yaml') : null;
const endpoint = (connection) => {
  const u = new URL(connection);
  return `${['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? 'loopback' : u.hostname}:${u.port || 5432}${u.pathname}`;
};
if (
  daily?.database &&
  endpoint(test.database.connectionString) === endpoint(daily.database.connectionString)
)
  throw Error('TEST database must differ from daily database');
const schema = `capability_ui_${randomBytes(8).toString('hex')}`;
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-capability-ui-'));
const database = { ...test.database, schema };
const pool = createPool(database, () => {});
let api;
let cleaned = false;
const close = async () => {
  if (cleaned) return;
  cleaned = true;
  try {
    await api?.app.close();
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
    rmSync(directory, { recursive: true, force: true });
  }
  console.log('cleanup: schema=true attachments=true temporary-cookie-only=true');
};
process.once('SIGTERM', () => void close().then(() => process.exit(0)));
process.once('SIGINT', () => void close().then(() => process.exit(0)));
try {
  await migrate(pool, resolve('migrations'), schema);
  api = await buildApp(
    configSchema.parse({
      database,
      server: { host: '127.0.0.1', port: 4336 },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      artifacts: { directory },
      browserUse: { launchRoot: resolve(directory, 'browser'), headless: true },
      identity: { cookieName: `test_${schema}` },
      logging: { level: 'silent' },
      secrets: { masterKey: randomBytes(32).toString('base64') }
    })
  );
  const response = await api.app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'capability-ui@example.test', password: 'Capability-ui-isolated-123' }
  });
  if (response.statusCode !== 201) throw Error(`Register failed: ${response.statusCode}`);
  if (process.argv.includes('--enterprise')) {
    const account = (
      await pool.query(
        `SELECT m.account_id FROM identity_account_memberships m
      JOIN identity_users u ON u.id=m.user_id WHERE u.email=$1`,
        ['capability-ui@example.test']
      )
    ).rows[0];
    const tenantId = newEntityId(),
      memberId = newEntityId();
    await pool.query(
      "INSERT INTO identity_tenants(id,name,status,kind) VALUES($1,'授权体验测试企业','active','organization')",
      [tenantId]
    );
    await pool.query(
      `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
      VALUES($1,$2,'capability-ui-member@example.test','授权体验管理员','active','[]','',now(),now())`,
      [memberId, tenantId]
    );
    await pool.query(
      'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
      [memberId, account.account_id, tenantId]
    );
    await pool.query(
      "INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='tenant_admin'",
      [memberId]
    );
    console.log(`Isolated enterprise: /tenant/capability-policies?tid=${tenantId}`);
  }
  if (process.argv.includes('--inventory')) {
    const cookies = response.headers['set-cookie'];
    const cookie = (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
    const result = await api.app.inject({
      url: '/api/v1/account/capability-authorizations',
      headers: { cookie }
    });
    if (result.statusCode !== 200) throw Error(`Inventory failed: ${result.statusCode}`);
    const capabilities = result
      .json()
      .capabilities.map(
        ({
          id,
          title,
          description,
          domain,
          provider,
          registered,
          unavailableReason,
          capability,
          operation
        }) => ({
          id,
          title,
          description,
          domain,
          provider,
          registered,
          unavailableReason,
          capability,
          operation
        })
      );
    const actual = new Set(capabilities.map((capability) => capability.id));
    const missing = builtinModules.flatMap((module) =>
      (module.capabilities ?? []).filter((id) => !actual.has(id))
    );
    if (missing.length)
      throw Error(`Builtin capabilities missing from the running API: ${missing.join(', ')}`);
    const output = resolve('.local/capability-inventory.json');
    writeFileSync(
      output,
      JSON.stringify({ capturedAt: new Date().toISOString(), capabilities }, null, 2) + '\n'
    );
    console.log(
      JSON.stringify({
        output,
        count: capabilities.length,
        registered: capabilities.filter((c) => c.registered).length
      })
    );
    await close();
  } else if (process.argv.includes('--benchmark')) {
    const cookies = response.headers['set-cookie'];
    const cookie = (Array.isArray(cookies) ? cookies[0] : cookies).split(';')[0];
    const timings = {};
    const timed = async (label, options) => {
      const start = performance.now();
      const r = await api.app.inject({ ...options, headers: { cookie } });
      (timings[label] ??= []).push(Math.round(performance.now() - start));
      if (r.statusCode !== 200) throw Error(`${label}: ${r.statusCode} ${r.body}`);
      return r.json();
    };
    let catalog;
    for (let i = 0; i < 3; i++)
      catalog = await timed('catalog', { url: '/api/v1/account/capability-authorizations' });
    let revision = 0;
    for (let i = 0; i < 3; i++) {
      const r = await timed('single', {
        method: 'POST',
        url: '/api/v1/account/capability-settings',
        payload: { capability: 'knowledge.search', enabled: i % 2 === 0, revision }
      });
      revision = r.revision;
    }
    catalog = await timed('catalog', { url: '/api/v1/account/capability-authorizations' });
    for (const enabled of [true, false]) {
      await timed('batch', {
        method: 'POST',
        url: '/api/v1/account/capability-settings/batch',
        payload: {
          enabled,
          items: catalog.capabilities
            .filter((c) => c.canAuthorize && c.enabled !== enabled)
            .map((c) => ({
              capability: c.id,
              revision: c.settingsRevision,
              definitionDigest: c.definitionDigest
            }))
        }
      });
      catalog = await timed('catalog', { url: '/api/v1/account/capability-authorizations' });
    }
    console.log(JSON.stringify({ capabilities: catalog.capabilities.length, timings }));
    await close();
  } else {
    await api.app.listen({ host: '127.0.0.1', port: 4336 });
    if (process.argv.includes('--verify-ui')) {
      const { verifyCapabilityAuthorizationUI } = await import('./capability-authorization-ui.mjs');
      await verifyCapabilityAuthorizationUI('http://127.0.0.1:4336');
      await close();
    } else {
      console.log('Isolated UI: http://127.0.0.1:4336/settings?section=authorizations');
      console.log('Synthetic login: capability-ui@example.test / Capability-ui-isolated-123');
    }
  }
} catch (error) {
  await close();
  throw error;
}
