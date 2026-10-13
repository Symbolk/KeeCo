// Full application UI review against the current workspace and an isolated TEST schema.
import assert from 'node:assert/strict';
import { newEntityId } from '@keeco/ids';
import { PgIdentityStore, hashPassword } from '@keeco/identity';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import http from 'node:http';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';
const schema = `ui_system_${randomBytes(8).toString('hex')}`;
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-ui-system-'));
let pool, app, bridge, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    bridge?.closeAllConnections();
    if (bridge?.listening) await new Promise((done) => bridge.close(done));
    await app?.close();
    try {
      if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool?.end();
      rmSync(directory, { recursive: true, force: true });
    }
    console.log(JSON.stringify({ cleaned: true, schema }));
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
try {
  const base = await loadConfig('.local/test-database.yaml');
  assert.ok(base.database, 'Dedicated TEST database is required');
  const connection = new URL(base.database.connectionString);
  assert.equal(connection.hostname, '127.0.0.1');
  assert.equal(connection.port, '55432');
  const database = { ...base.database, schema, maxConnections: 6 };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      server: { host: '127.0.0.1', port: 4346 },
      artifacts: { directory },
      identity: { cookieName: `keeco_${schema}` },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'silent' }
    })
  ));
  const sessions = {};
  const accounts = {};
  for (const role of ['personal', 'admin', 'enterprise']) {
    const email = `ui-${role}@example.test`;
    const password = randomBytes(24).toString('base64url');
    accounts[role] = { email, password };
    const result = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email,
        password,
        displayName: role === 'personal' ? '界面验收个人账号' : role === 'enterprise' ? '界面验收企业管理员' : '界面验收管理账号'
      }
    });
    assert.equal(result.statusCode, 201, result.body);
    const cookies = result.headers['set-cookie'];
    sessions[role] = (Array.isArray(cookies) ? cookies : [cookies])
      .map((c) => c.split(';')[0])
      .join('; ');
    if (role === 'admin') {
      await pool.query(
        `INSERT INTO identity_user_roles(user_id,role_id) SELECT u.id,r.id FROM identity_users u CROSS JOIN identity_roles r WHERE u.email=$1 AND r.code='system_admin' ON CONFLICT DO NOTHING`,
        [email]
      );
      await pool.query(
        `UPDATE identity_users u SET roles=(SELECT jsonb_agg(r.code ORDER BY r.code) FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id WHERE ur.user_id=u.id) WHERE u.email=$1`,
        [email]
      );
    }
  }
  const organization = await app.inject({
    method: 'POST',
    url: '/api/center/v1/tenants',
    headers: { cookie: sessions.admin },
    payload: { name: '独立界面验收企业', kind: 'organization' }
  });
  assert.equal(organization.statusCode, 201, organization.body);
  const organizationId = organization.json().id;
  // Enterprise governance must be inspected with an actual organization member,
  // rather than assuming a platform role authorizes use of enterprise resources.
  const memberId = newEntityId();
  await new PgIdentityStore(pool).createUser({
    id: memberId, tenantId: organizationId,
    email: 'ui-enterprise-member@example.test', displayName: '界面验收企业成员',
    roles: ['tenant_admin'], passwordHash: await hashPassword(randomBytes(32).toString('base64url'))
  });
  await pool.query(`UPDATE identity_account_memberships SET account_id=(SELECT m.account_id FROM identity_account_memberships m JOIN identity_users u ON u.id=m.user_id WHERE u.email='ui-enterprise@example.test') WHERE user_id=$1`, [memberId]);
  await app.listen({ host: '127.0.0.1', port: 4346 });
  bridge = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:4347');
    if (['/__review/personal', '/__review/admin', '/__review/enterprise'].includes(url.pathname)) {
      const role = url.pathname.split('/').at(-1);
      // Re-authenticate after logout tests instead of reviving a revoked session.
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: accounts[role]
      });
      if (login.statusCode !== 200) {
        res.writeHead(502);
        res.end('Isolated sign-in failed');
        return;
      }
      const cookies = login.headers['set-cookie'];
      sessions[role] = (Array.isArray(cookies) ? cookies : [cookies])
        .map((c) => c.split(';')[0])
        .join('; ');
      res.writeHead(302, {
        'Set-Cookie': sessions[role].split('; ').map((c) => `${c}; Path=/; HttpOnly; SameSite=Lax`),
        Location:
          role === 'enterprise'
            ? `/tenant?tid=${organizationId}`
            : role === 'personal'
              ? '/'
              : '/applications'
      });
      res.end();
      return;
    }
    const proxy = http.request(
      {
        hostname: '127.0.0.1',
        port: 4346,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: '127.0.0.1:4347' }
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      }
    );
    proxy.on('error', () => {
      res.writeHead(502);
      res.end('Isolated API unavailable');
    });
    req.pipe(proxy);
  });
  await new Promise((done) => bridge.listen(4347, '127.0.0.1', done));
  writeFileSync(
    '.local/control-audit/browser-environment.json',
    JSON.stringify(
      {
        schema,
        directory,
        organizationId,
        personal: 'http://127.0.0.1:4347/__review/personal',
        admin: 'http://127.0.0.1:4347/__review/admin',
        enterprise: 'http://127.0.0.1:4347/__review/enterprise'
      },
      null,
      2
    )
  );
  console.log(
    JSON.stringify({
      ready: true,
      schema,
      personal: 'http://127.0.0.1:4347/__review/personal',
      admin: 'http://127.0.0.1:4347/__review/admin',
      enterprise: 'http://127.0.0.1:4347/__review/enterprise'
    })
  );
} catch (error) {
  console.error(error);
  await close();
  process.exitCode = 1;
}
