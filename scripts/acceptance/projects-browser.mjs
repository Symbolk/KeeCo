// Temporary personal-project browser acceptance. All writes are isolated.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { PgIdentityStore, hashPassword } from '@keeco/identity';
const managed = process.argv.includes('--managed');
const managedTenantId = newEntityId();
import { createPool, migrate } from '@keeco/storage';
import { PgProjects, PgSessionStore } from '@keeco/session';
import { buildApp } from '../../apps/api/dist/app.js';
const port = 4321;
const schema = 'projects_browser_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-projects-browser-'));
let pool, app, closing;
async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (pool) await pool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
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
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw Error('Dedicated test database required');
  const database = { ...loaded.database, schema };
  pool = createPool(database, () => {});
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database,
    ...(managed ? { runtime: { tenantId: managedTenantId } } : {}),
    server: { host: '127.0.0.1', port },
    artifacts: { directory },
    identity: { cookieName: 'keeco_' + schema },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  app = (await buildApp(config)).app;
  const email = 'project-browser@example.test',
    password = 'Project-browser-isolated-123';
  if (managed) {
    await new PgIdentityStore(pool).createUser({
      id: newEntityId(),
      tenantId: managedTenantId,
      email,
      displayName: '旧组织项目验收',
      roles: ['member'],
      passwordHash: await hashPassword(password)
    });
  } else {
    const registered = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password, displayName: '个人项目验收' }
    });
    if (registered.statusCode !== 201) throw Error('Registration failed');
  }
  const {
    rows: [user]
  } = await pool.query('SELECT id,tenant_id FROM identity_users WHERE email=$1', [email]);
  const actor = { tenantId: user.tenant_id, userId: user.id };
  const projects = new PgProjects(pool);
  const project = managed
    ? null
    : await projects.create(actor, {
        name: '个人产品发布',
        description: '整理调研、发布方案与演示页面。',
        commandKey: 'seed-project'
      });
  const store = new PgSessionStore(pool);
  const sessionId = newEntityId();
  await store.createSession({
    sessionId,
    tenantId: actor.tenantId,
    workspaceId: config.runtime.workspaceId,
    ownerType: 'human',
    ownerId: actor.userId,
    title: '发布方案讨论',
    now: new Date()
  });
  if (project) await projects.assign(actor, sessionId, project.id, 0);
  await app.listen({ host: '127.0.0.1', port });
  console.log(
    JSON.stringify({
      url:
        'http://127.0.0.1:' +
        port +
        (project ? '/session?project=' + project.id : '/session/' + sessionId),
      email,
      password,
      schema
    })
  );
} catch (error) {
  await close();
  throw error;
}
