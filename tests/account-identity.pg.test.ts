import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Context } from '@keeco/cordis';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  createAccountIdentityPlugin,
  hashPassword,
  hashSessionToken,
  LoginThrottle,
  newSessionToken,
  PgIdentityStore
} from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

const configPath = resolve('.local/test-database.yaml');
const describePg = existsSync(configPath) ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
function cookieOf(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  // One authoritative session cookie, not both legacy and account cookies.
  if (Array.isArray(value)) expect(value).toHaveLength(1);
  const cookie = (Array.isArray(value) ? value[0] : value) as string | undefined;
  if (!cookie) throw new Error('Expected authenticated session');
  return cookie.split(';')[0]!;
}
async function world() {
  const config = await loadConfig(configPath);
  if (!config.database) throw new Error('Missing test database');
  const schema = `account_identity_${randomBytes(8).toString('hex')}`;
  const database = { ...config.database, schema };
  const pool = createPool(database, () => {});
  cleanup.push(async () => {
    try {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool, resolve('migrations'), schema);
  const { app } = await buildApp(
    configSchema.parse({
      database,
      logging: { level: 'silent' },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    })
  );
  cleanup.push(() => app.close());
  const login = (password = 'personal-password-123') =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'person@example.test', password }
    });
  const register = async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'person@example.test', password: 'personal-password-123' }
    });
    expect(response.statusCode, response.body).toBe(201);
    return cookieOf(response);
  };
  return { pool, app, register, login, store: new PgIdentityStore(pool) };
}

describePg('account credentials independent of personal spaces', () => {
  it('deletes and recreates personal space while preserving account login, team authority and shared models', async () => {
    const { pool, app, register, login } = await world();
    const cookie = await register();
    const profile = (
      await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })
    ).json();
    const contexts = (
      await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } })
    ).json();
    expect(profile.accountId).toBe(contexts.accountId);
    const closure = await app.inject({
      method: 'POST',
      url: '/api/v1/account/purge',
      headers: { cookie }
    });
    expect(closure.statusCode).toBe(400);
    expect(closure.json().code).toBe('invalid_account_closure');
    expect(
      (await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } })).json()
    ).toEqual(contexts);
    const oldPersonal = contexts.contexts[0];
    const teamResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/team-spaces',
      headers: { cookie },
      payload: { name: 'Shared work' }
    });
    expect(teamResponse.statusCode, teamResponse.body).toBe(201);
    const team = teamResponse.json();
    const shared = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers?scope=platform',
      headers: { cookie, 'x-keeco-context': team.contextId },
      payload: { providerKey: 'shared', name: 'Shared', baseUrl: 'https://example.invalid/v1' }
    });
    expect(shared.statusCode).toBe(201);
    const deleted = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space/delete',
      headers: { cookie }
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.headers['set-cookie']).toBeUndefined();
    expect(
      (await pool.query('SELECT 1 FROM identity_users WHERE id=$1', [oldPersonal.id])).rowCount
    ).toBe(0);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })).json()
    ).toEqual(profile);
    expect(
      (await app.inject({ url: '/api/v1/models/available', headers: { cookie } })).statusCode
    ).toBe(409);
    expect(
      (
        await app.inject({
          url: '/api/v1/models/available',
          headers: { cookie, 'x-keeco-context': oldPersonal.id }
        })
      ).statusCode
    ).toBe(403);
    const resumed = await login();
    expect(resumed.statusCode, resumed.body).toBe(200);
    expect(resumed.json()).toMatchObject({ requiresSelection: true, candidates: [] });
    const second = cookieOf(resumed);
    const providers = await app.inject({
      url: '/api/v1/model-providers?scope=platform',
      headers: { cookie: second, 'x-keeco-context': team.contextId }
    });
    expect(providers.statusCode, providers.body).toBe(200);
    expect(providers.json().data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: shared.json().data.id })])
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/team-spaces/${team.id}/invitations`,
          headers: { cookie: second },
          payload: {}
        })
      ).statusCode
    ).toBe(201);
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'person@example.test', password: 'another-password-456' }
    });
    expect(duplicate.statusCode).toBe(409);
    const change = await app.inject({
      method: 'POST',
      url: '/api/v1/account/password',
      headers: { cookie },
      payload: { currentPassword: 'personal-password-123', newPassword: 'changed-password-456' }
    });
    expect(change.statusCode, change.body).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie: second } })).statusCode
    ).toBe(401);
    expect((await login()).statusCode).toBe(401);
    expect((await login('changed-password-456')).statusCode).toBe(200);
    const recreated = await app.inject({
      method: 'POST',
      url: '/api/v1/account/personal-space',
      headers: { cookie },
      payload: {}
    });
    expect(recreated.statusCode, recreated.body).toBe(201);
    expect(recreated.json().contextId).not.toBe(oldPersonal.id);
    expect(recreated.json().tenantId).not.toBe(oldPersonal.tenantId);
    expect(
      (await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } })).json()
    ).toMatchObject({
      accountId: profile.accountId,
      contexts: expect.arrayContaining([
        expect.objectContaining({ id: team.contextId }),
        expect.objectContaining({ id: recreated.json().contextId })
      ])
    });
    expect(
      (await app.inject({ url: '/api/v1/models/available', headers: { cookie } })).statusCode
    ).toBe(200);
    await pool.query("UPDATE identity_accounts SET status='disabled' WHERE id=$1", [
      profile.accountId
    ]);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })).statusCode
    ).toBe(401);
    expect((await login('changed-password-456')).statusCode).toBe(401);
  });

  it('promotes a verified historical personal login and retires old tokens without changing authorship', async () => {
    const { pool, app, login, store } = await world();
    const user = await store.createPersonalAccount({
      tenantId: 'legacy-personal',
      tenantName: 'Legacy',
      userId: 'legacy-user',
      email: 'person@example.test',
      displayName: 'Person',
      passwordHash: await hashPassword('personal-password-123')
    });
    const token = newSessionToken();
    await store.createSession({
      id: 'legacy-session',
      userId: user.id,
      tenantId: user.tenantId,
      tokenHash: hashSessionToken(token),
      rememberMe: false,
      expiresAt: '2027-01-01T00:00:00.000Z',
      ip: null,
      userAgent: null
    });
    const cookieName = configSchema.parse({}).identity.cookieName;
    const before = await app.inject({
      url: '/api/v1/me',
      headers: { cookie: `${cookieName}=${token}` }
    });
    expect(before.statusCode).toBe(200);
    const shared = await app.inject({
      method: 'POST',
      url: '/api/v1/team-spaces',
      headers: { cookie: `${cookieName}=${token}` },
      payload: { name: 'Historical team' }
    });
    expect(shared.statusCode).toBe(201);
    const prematureClosure = await app.inject({
      method: 'POST',
      url: '/api/v1/account/purge',
      headers: { cookie: `${cookieName}=${token}` }
    });
    expect(prematureClosure.statusCode).toBe(409);
    expect(prematureClosure.json().code).toBe('account_closure_pending');
    expect(await store.getUser(user.id)).not.toBeNull();
    const response = await login();
    expect(response.statusCode, response.body).toBe(200);
    const cookie = cookieOf(response);
    expect((await store.getUser(user.id))!.id).toBe(user.id);
    expect((await store.getUser(user.id))!.passwordHash).toBe(user.passwordHash);
    expect((await app.inject({ url: '/api/v1/me', headers: { cookie } })).json().id).toBe(user.id);
    expect(
      (await app.inject({ url: '/api/v1/me', headers: { cookie: `${cookieName}=${token}` } }))
        .statusCode
    ).toBe(401);
    await store.createUser({
      id: 'managed-person',
      tenantId: configSchema.parse({}).runtime.tenantId,
      email: user.email,
      displayName: 'Managed',
      roles: ['member'],
      passwordHash: user.passwordHash
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/account/password',
          headers: { cookie },
          payload: { currentPassword: 'personal-password-123', newPassword: 'changed-password-456' }
        })
      ).statusCode
    ).toBe(200);
    // The retired personal hash must not shadow a valid enterprise credential
    // with the same email and historical password.
    const managedLogin = await login();
    expect(managedLogin.statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/me', headers: { cookie: cookieOf(managedLogin) } })).json()
        .id
    ).toBe('managed-person');
    expect(
      (
        await app.inject({
          url: '/api/v1/account/profile',
          headers: { cookie: cookieOf(managedLogin) }
        })
      ).statusCode
    ).toBe(401);
    await pool.query("UPDATE identity_sessions SET revoked_at=NULL WHERE id='legacy-session'");
    expect(
      (await app.inject({ url: '/api/v1/me', headers: { cookie: `${cookieName}=${token}` } }))
        .statusCode
    ).toBe(401);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/center/v1/auth/logout',
      headers: { cookie }
    });
    expect(logout.statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })).statusCode
    ).toBe(401);
  });

  it('drains a real password transaction before Cordis disposal completes', async () => {
    const { pool, register, app } = await world();
    const cookie = await register();
    const account = (
      await app.inject({ url: '/api/v1/account/profile', headers: { cookie } })
    ).json();
    const ctx = new Context();
    const fiber = ctx.plugin(
      createAccountIdentityPlugin(pool, {
        sessionTtlMs: 3600000,
        rememberMeTtlMs: 3600000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60000 })
      })
    );
    await fiber;
    const service = ctx.accountIdentity.accounts;
    const principal = await service.resolve(cookie.slice(cookie.indexOf('=') + 1));
    expect(principal).not.toBeNull();
    const lock = await pool.connect();
    let change: Promise<void> | undefined;
    try {
      await lock.query('BEGIN');
      const pid = (await lock.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!
        .pid;
      await lock.query('SELECT id FROM identity_accounts WHERE id=$1 FOR UPDATE', [
        account.accountId
      ]);
      change = service.changePassword(
        principal!.authentication,
        'personal-password-123',
        'changed-password-456'
      );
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
      let disposed = false;
      const closing = fiber.dispose().then(() => {
        disposed = true;
      });
      await expect
        .poll(() =>
          service
            .login({
              email: 'person@example.test',
              password: 'personal-password-123',
              ip: null,
              userAgent: null
            })
            .then(
              () => false,
              () => true
            )
        )
        .toBe(true);
      expect(disposed).toBe(false);
      await lock.query('COMMIT');
      await change;
      await closing;
      expect(disposed).toBe(true);
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
      await change;
      await fiber.dispose();
    }
  });
});
