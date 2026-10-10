import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  EnterpriseCodeService,
  hashPassword,
  PgIdentityStore,
  verifyPassword
} from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
function cookieOf(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  const cookie = (Array.isArray(value) ? value[0] : value) as string | undefined;
  if (!cookie) throw new Error('Expected authenticated session');
  return cookie.split(';')[0]!;
}
async function world() {
  const loaded = await loadConfig(databaseConfig);
  if (!loaded.database) throw new Error('Integration database is not configured');
  const schema = `personal_enroll_${randomBytes(8).toString('hex')}`;
  const directory = mkdtempSync(resolve(tmpdir(), 'keeco-personal-entry-'));
  cleanup.push(async () => rmSync(directory, { recursive: true, force: true }));
  const database = { ...loaded.database, schema };
  const pool = createPool(database, () => {});
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool, resolve('migrations'), schema);
  const store = new PgIdentityStore(pool);
  await store.createUser({
    id: 'employee',
    tenantId: 'company',
    email: 'person@example.test',
    displayName: 'Person',
    roles: ['member'],
    passwordHash: await hashPassword('managed-password-123')
  });
  const { app } = await buildApp(
    configSchema.parse({
      database,
      artifacts: { directory },
      identity: { cookieName: 'keeco_' + schema },
      runtime: { tenantId: 'company' },
      logging: { level: 'silent' },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    })
  );
  cleanup.push(() => app.close());
  const login = (password: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'person@example.test', password }
    });
  const managed = cookieOf(await login('managed-password-123'));
  const enroll = (password = 'personal-password-456', currentPassword = 'managed-password-123') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space',
      headers: { cookie: managed },
      payload: { password, currentPassword }
    });
  return { pool, store, app, login, managed, enroll };
}

describePg('personal enrollment from an enterprise login', () => {
  it('keeps projects available without personal enrollment while personal entry requires independent credentials', async () => {
    const { app, managed, enroll, store } = await world();
    const projects = (cookie: string) =>
      app.inject({ url: '/api/v1/projects', headers: { cookie } });
    expect((await projects(managed)).json()).toMatchObject({
      available: true,
      projects: []
    });
    const created = await enroll();
    expect(created.statusCode, created.body).toBe(201);
    const personal = cookieOf(created);
    expect((await projects(personal)).json()).toMatchObject({ available: true });
    const project = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: { cookie: personal },
      payload: { name: 'My project', description: '', commandKey: 'personal-entry-project' }
    });
    expect(project.statusCode, project.body).toBe(200);
    const enter = (password?: string, cookie = managed) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/account/personal-space/enter',
        headers: { cookie },
        payload: password ? { password } : {}
      });
    expect((await enter()).statusCode).toBe(400);
    for (const password of ['wrong-password', 'managed-password-123']) {
      const refused = await enter(password);
      expect(refused.statusCode, refused.body).toBe(401);
      expect(refused.headers['set-cookie']).toBeUndefined();
    }
    const entered = await enter('personal-password-456');
    expect(entered.statusCode, entered.body).toBe(200);
    expect(entered.json()).toEqual(created.json());
    expect((await projects(cookieOf(entered))).json().projects).toEqual([project.json().project]);
    expect((await enter(undefined, personal)).statusCode).toBe(200);
    expect((await projects(managed)).json().available).toBe(true);
    expect((await store.getUser('employee'))?.tenantId).toBe('company');
  });

  it('keeps one account and independent credentials through enterprise credential reset, suspension and exit', async () => {
    const { pool, store, app, login, managed, enroll } = await world();
    const before = (
      await app.inject({ url: '/api/v1/account/contexts', headers: { cookie: managed } })
    ).json();
    expect((await enroll('personal-password-456', 'wrong-password')).statusCode).toBe(400);
    expect((await enroll('managed-password-123')).statusCode).toBe(400);
    const results = await Promise.all([enroll(), enroll()]);
    expect(results.map((r) => r.statusCode).sort(), results.map((r) => r.body).join('\n')).toEqual([
      201, 409
    ]);
    const created = results.find((r) => r.statusCode === 201)!;
    const personal = cookieOf(created);
    const personalId = created.json().contextId as string;
    const contexts = (
      await app.inject({ url: '/api/v1/account/contexts', headers: { cookie: personal } })
    ).json();
    expect(contexts.accountId).toBe(before.accountId);
    expect(contexts.contexts).toHaveLength(2);
    expect(contexts.contexts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'employee', kind: 'organization' }),
        expect.objectContaining({ id: personalId, kind: 'personal' })
      ])
    );
    expect(
      await verifyPassword('personal-password-456', (await store.getUser(personalId))!.passwordHash)
    ).toBe(true);
    expect(
      await verifyPassword('managed-password-123', (await store.getUser('employee'))!.passwordHash)
    ).toBe(true);
    const provider = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers?scope=own',
      headers: { cookie: personal },
      payload: {
        providerKey: 'mine',
        name: 'Personal model',
        baseUrl: 'https://example.invalid/v1',
        apiKey: 'fixture-personal-secret'
      }
    });
    expect(provider.statusCode, provider.body).toBe(201);
    expect(provider.json().data.ownerUserId).toBe(personalId);
    const team = await app.inject({
      method: 'POST',
      url: '/api/v1/team-spaces',
      headers: { cookie: personal },
      payload: { name: 'Independent' }
    });
    expect(team.statusCode).toBe(201);
    // A managed credential proves only its own membership, even after a reset
    // by an administrator who does not possess the person's own password.
    await store.updatePassword(
      'employee',
      await hashPassword('admin-reset-password-789'),
      new Date().toISOString()
    );
    const resetLogin = await login('admin-reset-password-789');
    expect(resetLogin.statusCode).toBe(200);
    const reset = cookieOf(resetLogin);
    for (const cookie of [managed, reset]) {
      const restricted = (
        await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } })
      ).json();
      expect(restricted.contexts).toHaveLength(1);
      expect(restricted.contexts[0].id).toBe('employee');
      for (const context of [personalId, team.json().contextId as string]) {
        const denied = await app.inject({
          url: '/api/v1/models/available',
          headers: { cookie, 'x-keeco-context': context }
        });
        expect(denied.statusCode).toBe(403);
        expect(denied.json().error.code).toBe('account_authentication_required');
      }
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/account/contexts/leave',
            headers: { cookie },
            payload: { contextId: team.json().contextId }
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/team-spaces',
            headers: { cookie },
            payload: { name: 'Stolen' }
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            url: `/api/v1/team-spaces/${team.json().id}/members`,
            headers: { cookie }
          })
        ).statusCode
      ).toBe(403);
    }
    const overwrite = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space',
      headers: { cookie: reset },
      payload: { currentPassword: 'admin-reset-password-789', password: 'attacker-password-456' }
    });
    expect(overwrite.statusCode).toBe(409);
    expect(overwrite.json().code).toBe('personal_space_exists');
    expect((await login('personal-password-456')).statusCode).toBe(200);

    await store.createUser({
      id: 'other-admin',
      tenantId: 'other-company',
      email: 'admin@example.test',
      displayName: 'Admin',
      roles: ['tenant_admin'],
      passwordHash: 'unusable:fixture'
    });
    const invitation = await new EnterpriseCodeService({ pool }).issue({
      tenantId: 'other-company',
      actorUserId: 'other-admin'
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/enterprise-codes/redeem',
          headers: { cookie: reset },
          payload: { code: invitation.code }
        })
      ).statusCode
    ).toBe(403);
    // A personal login keeps its independent authentication even while its
    // selected business context is an enterprise membership.
    const joined = await app.inject({
      method: 'POST',
      url: '/api/v1/enterprise-codes/redeem',
      headers: { cookie: personal, 'x-keeco-context': 'employee' },
      payload: { code: invitation.code }
    });
    expect(joined.statusCode, joined.body).toBe(201);

    await store.setUserStatus('employee', 'suspended', new Date().toISOString());
    expect(
      (
        await app.inject({
          url: '/api/v1/models/available',
          headers: { cookie: personal, 'x-keeco-context': 'employee' }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: '/api/v1/model-providers?scope=own',
          headers: { cookie: personal }
        })
      ).json().data
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: provider.json().data.id })]));
    expect((await login('personal-password-456')).statusCode).toBe(200);
    await pool.query("UPDATE identity_tenants SET status='suspended' WHERE id='company'");
    expect(
      (await app.inject({ url: '/api/v1/models/available', headers: { cookie: personal } }))
        .statusCode
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/account/contexts/leave',
          headers: { cookie: personal },
          payload: { contextId: 'employee' }
        })
      ).statusCode
    ).toBe(200);
    expect((await login('personal-password-456')).statusCode).toBe(200);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM identity_audit_log WHERE action='account.personal_space.create'"
        )
      ).rows[0].n
    ).toBe(1);
  });

  it('does not merge same-email accounts, accepts no stale password proof and refuses unsupported enterprise assurance', async () => {
    const { pool, store, app, enroll } = await world();
    await expect(
      store.createPersonalAccount({
        tenantId: 'bad',
        tenantName: 'Bad',
        userId: 'bad-user',
        email: 'person@example.test',
        displayName: 'Bad',
        passwordHash: await hashPassword('personal-password-456'),
        participation: { sourceUserId: 'employee', verifiedPasswordHash: 'stale-proof' }
      })
    ).rejects.toMatchObject({ code: 'source_identity_changed' });
    expect(
      (await pool.query("SELECT 1 FROM identity_tenants WHERE kind='personal'")).rowCount
    ).toBe(0);
    await pool.query("UPDATE identity_tenants SET sso_required=true WHERE id='company'");
    expect((await enroll()).statusCode).toBe(403);
    await pool.query("UPDATE identity_tenants SET sso_required=false WHERE id='company'");
    const other = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'person@example.test', password: 'unrelated-password-123' }
    });
    expect(other.statusCode).toBe(201);
    const response = await enroll();
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('email_already_registered');
    expect(
      (
        await pool.query(
          'SELECT count(DISTINCT account_id)::int AS n FROM identity_account_memberships'
        )
      ).rows[0].n
    ).toBe(2);
    expect(
      (await pool.query("SELECT count(*)::int AS n FROM identity_tenants WHERE kind='personal'"))
        .rows[0].n
    ).toBe(1);
  });

  it('does not let managed credentials reacquire the account after personal-space deletion', async () => {
    const { pool, app, enroll } = await world();
    const created = await enroll();
    expect(created.statusCode, created.body).toBe(201);
    const purged = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space/delete',
      headers: { cookie: cookieOf(created) }
    });
    expect(purged.statusCode, purged.body).toBe(200);
    expect(
      (await pool.query('SELECT 1 FROM identity_users WHERE id=$1', [created.json().contextId]))
        .rowCount
    ).toBe(0);
    const attempt = await enroll('replacement-password-456');
    expect(attempt.statusCode).toBe(409);
    expect(attempt.json().code).toBe('personal_space_exists');
    expect(
      (await pool.query("SELECT 1 FROM identity_tenants WHERE kind='personal'")).rowCount
    ).toBe(0);
  });

  it('waits for governance before locking a user and rejects a password proof reset while waiting', async () => {
    const { pool, store } = await world();
    const source = (await store.getUser('employee'))!;
    const personalHash = await hashPassword('personal-password-456');
    const replacementHash = await hashPassword('managed-reset-456');
    const governance = await pool.connect();
    let enrollment: Promise<unknown> | undefined;
    try {
      await governance.query('BEGIN');
      const pid = (await governance.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
        .rows[0]!.pid;
      await governance.query("SELECT id FROM identity_tenants WHERE id='company' FOR UPDATE");
      enrollment = store
        .createPersonalAccount({
          tenantId: 'raced',
          tenantName: 'Raced',
          userId: 'raced-user',
          email: source.email,
          displayName: source.displayName,
          passwordHash: personalHash,
          participation: { sourceUserId: source.id, verifiedPasswordHash: source.passwordHash }
        })
        .catch((error: unknown) => error);
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                'SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',
                [pid]
              )
            ).rowCount,
          { timeout: 5000 }
        )
        .toBeGreaterThan(0);
      // If enrollment locked the user before waiting on the tenant this would
      // deadlock with governance's tenant -> user order.
      await governance.query("SET LOCAL lock_timeout='2s'");
      await governance.query("UPDATE identity_users SET password_hash=$1 WHERE id='employee'", [
        replacementHash
      ]);
      await governance.query('COMMIT');
      expect(await enrollment).toMatchObject({ code: 'source_identity_changed' });
      expect(
        (await pool.query("SELECT 1 FROM identity_tenants WHERE kind='personal'")).rowCount
      ).toBe(0);
    } finally {
      await governance.query('ROLLBACK');
      governance.release();
      await enrollment;
    }
  });
});
