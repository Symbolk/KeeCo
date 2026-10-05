import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  ACCOUNT_ERRORS,
  IdentityService,
  InMemoryIdentityStore,
  LoginThrottle,
  NotPersonalSpaceError,
  PgIdentityStore
} from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * D7 account deletion (slice E): the consumer deletion right — one atomic
 * purge of a whole personal space. Endpoint-level coverage runs on the
 * in-memory store; the cascade, tombstone-audit and kind-guard invariants
 * run against real PostgreSQL.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

function makeIdentity(store: InMemoryIdentityStore | PgIdentityStore): IdentityService {
  return new IdentityService({
    store,
    tenantId: 'local',
    sessionTtlMs: 8 * 3_600_000,
    rememberMeTtlMs: 30 * 86_400_000,
    throttle: new LoginThrottle({ maxAttempts: 3, lockoutMs: 900_000 })
  });
}

async function appWithIdentity(identity: IdentityService): Promise<FastifyInstance> {
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), { identity });
  cleanup.push(() => built.app.close());
  return built.app;
}

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : header;
  expect(typeof value).toBe('string');
  return value as string;
}

async function registerAndPurge(server: FastifyInstance, email: string) {
  const registered = await server.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password: 'Sup3rSecret!', displayName: 'Purge Me' }
  });
  expect(registered.statusCode).toBe(201);
  const cookie = sessionCookie(registered).split(';')[0]!;
  const purged = await server.inject({
    method: 'POST',
    url: '/api/v1/account/purge',
    headers: { cookie }
  });
  return { registered, purged, cookie };
}

describe('account purge endpoint (in-memory)', () => {
  it('purges a personal space: 200, cookie cleared, the session dies with the space', async () => {
    const server = await appWithIdentity(makeIdentity(new InMemoryIdentityStore()));
    const email = `purge-${randomBytes(4).toString('hex')}@example.com`;
    const { purged, cookie } = await registerAndPurge(server, email);
    expect(purged.statusCode).toBe(200);
    expect(purged.json()).toEqual({ ok: true });
    expect(String(purged.headers['set-cookie'])).toContain('Max-Age=0');
    // The calling session is gone: /me with the same cookie is unauthenticated.
    const me = await server.inject({ url: '/api/v1/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
    // Re-registration with the same email owns a fresh space again.
    const again = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'Sup3rSecret!', displayName: 'Purge Me' }
    });
    expect(again.statusCode).toBe(201);
  });

  it('requires authentication', async () => {
    const server = await appWithIdentity(makeIdentity(new InMemoryIdentityStore()));
    const response = await server.inject({ method: 'POST', url: '/api/v1/account/purge' });
    expect(response.statusCode).toBe(401);
  });

  it('rejects organization tenants as not_personal_space (404) and keeps everything', async () => {
    const store = new InMemoryIdentityStore({ provisionTenantAnchors: true });
    const identity = makeIdentity(store);
    await identity.createUser({
      email: 'org-admin@example.com',
      displayName: 'Org Admin',
      password: 'Sup3rSecret!',
      roles: ['tenant_admin']
    });
    const server = await appWithIdentity(identity);
    const login = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'org-admin@example.com', password: 'Sup3rSecret!' }
    });
    expect(login.statusCode).toBe(200);
    const cookie = sessionCookie(login).split(';')[0]!;
    const purged = await server.inject({
      method: 'POST',
      url: '/api/v1/account/purge',
      headers: { cookie }
    });
    expect(purged.statusCode).toBe(404);
    expect(purged.json().code).toBe(ACCOUNT_ERRORS.notPersonalSpace);
    // The account still logs in afterwards.
    const relogin = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'org-admin@example.com', password: 'Sup3rSecret!' }
    });
    expect(relogin.statusCode).toBe(200);
  });
});

describePg('account purge (PostgreSQL)', () => {
  async function makeWorld(): Promise<{ pool: Pool; identity: IdentityService }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    return { pool, identity: makeIdentity(new PgIdentityStore(pool)) };
  }

  it('cascades the whole personal space and leaves only the platform tombstone audit', async () => {
    const { pool, identity } = await makeWorld();
    const email = `purge-${randomBytes(4).toString('hex')}@example.com`;
    const registered = await identity.registerPersonalAccount({
      email,
      password: 'Sup3rSecret!',
      ip: null,
      userAgent: null
    });
    if (!registered.ok) throw new Error('registration failed');
    const { user } = registered;
    const tenantId = user.tenantId;

    // Seed the identity-domain rows a lived-in personal space accumulates.
    await pool.query(
      `INSERT INTO identity_audit_log
         (tenant_id, actor_user_id, action, resource_type, resource_id, created_at)
       VALUES ($1, $2, 'user.login', 'user', $2, now())`,
      [tenantId, user.id]
    );
    await pool.query(
      `INSERT INTO identity_external_identities
         (id, identity_user_id, legacy_user_id, provider, open_id, union_id,
          email_snapshot, display_name_snapshot, external_org_id, bound_at)
       VALUES ($1, $2, $3, 'feishu', $4, '', $5, 'Purge Me', '', now())`,
      [
        `ext_${randomBytes(6).toString('hex')}`,
        user.id,
        `legacy_${user.id}`,
        randomBytes(4).toString('hex'),
        email
      ]
    );
    await pool.query(
      `INSERT INTO identity_migration_map (legacy_user_id, identity_user_id, email, action)
       VALUES ($1, $2, $3, 'migrated')`,
      [`map_${user.id}`, user.id, email]
    );
    await pool.query(
      `INSERT INTO identity_service_accounts (id, tenant_id, name, owner_user_id)
       VALUES ($1, $2, 'purge-bot', $3)`,
      [randomBytes(6).toString('hex'), tenantId, user.id]
    );
    await pool.query(`INSERT INTO tenant_quotas (tenant_id) VALUES ($1)`, [tenantId]);

    const result = await identity.purgeOwnAccount(user.id);
    expect(result).toEqual({ ok: true });

    const count = async (sql: string, params: unknown[]): Promise<number> => {
      const r = await pool.query<{ count: string }>(sql, params);
      return Number(r.rows[0]!.count);
    };
    expect(await count('SELECT count(*) FROM identity_users WHERE id = $1', [user.id])).toBe(0);
    expect(
      await count('SELECT count(*) FROM identity_sessions WHERE user_id = $1', [user.id])
    ).toBe(0);
    expect(
      await count('SELECT count(*) FROM identity_user_roles WHERE user_id = $1', [user.id])
    ).toBe(0);
    expect(
      await count('SELECT count(*) FROM identity_external_identities WHERE identity_user_id = $1', [
        user.id
      ])
    ).toBe(0);
    expect(
      await count('SELECT count(*) FROM identity_service_accounts WHERE tenant_id = $1', [tenantId])
    ).toBe(0);
    expect(await count('SELECT count(*) FROM tenant_quotas WHERE tenant_id = $1', [tenantId])).toBe(
      0
    );
    expect(await count('SELECT count(*) FROM identity_tenants WHERE id = $1', [tenantId])).toBe(0);
    // The tenant's own audit rows die with the space…
    expect(
      await count('SELECT count(*) FROM identity_audit_log WHERE tenant_id = $1', [tenantId])
    ).toBe(0);
    // …and the only trace is the platform-anchor tombstone.
    const tombstone = await pool.query(
      `SELECT action, resource_type, resource_id, payload FROM identity_audit_log
       WHERE tenant_id = '' AND action = 'personal_space.purged' AND resource_id = $1`,
      [tenantId]
    );
    expect(tombstone.rows).toHaveLength(1);
    expect(tombstone.rows[0]!.payload).toEqual({
      tenantId,
      userId: user.id,
      accountId: expect.any(String)
    });
    // The migration map keeps its audit row, detached from the purged user.
    const map = await pool.query(
      `SELECT identity_user_id FROM identity_migration_map WHERE legacy_user_id = $1`,
      [`map_${user.id}`]
    );
    expect(map.rows[0]!.identity_user_id).toBeNull();
    // Login resolution finds nothing: same code as an unknown email.
    const login = await identity.login({
      email,
      password: 'Sup3rSecret!',
      ip: null,
      userAgent: null
    });
    expect(login.ok).toBe(false);
    // The email is free again (registration uniqueness is over live personal spaces).
    const again = await identity.registerPersonalAccount({
      email,
      password: 'Sup3rSecret!',
      ip: null,
      userAgent: null
    });
    expect(again.ok).toBe(true);
  });

  it('fails closed on organization tenants: NotPersonalSpaceError, nothing deleted', async () => {
    const { pool, identity } = await makeWorld();
    const runId = randomBytes(4).toString('hex');
    const org = `tnt_it_e_org_${runId}`;
    await pool.query(`INSERT INTO identity_tenants (id, name) VALUES ($1, $2)`, [
      org,
      `Org ${runId}`
    ]);
    const store = new PgIdentityStore(pool);
    const user = await store.createUser({
      id: `usr_it_e_${runId}`,
      tenantId: org,
      email: `org-${runId}@example.com`,
      displayName: 'Org Member',
      roles: ['member'],
      passwordHash: 'unusable:it'
    });
    await expect(
      store.purgePersonalSpace({
        tenantId: org,
        userId: user.id,
        purgedAt: new Date().toISOString()
      })
    ).rejects.toBeInstanceOf(NotPersonalSpaceError);
    // Nothing was deleted.
    const users = await pool.query('SELECT count(*) FROM identity_users WHERE id = $1', [user.id]);
    expect(Number(users.rows[0]!.count)).toBe(1);
    const tenants = await pool.query('SELECT count(*) FROM identity_tenants WHERE id = $1', [org]);
    expect(Number(tenants.rows[0]!.count)).toBe(1);
    const purgeResult = await identity.purgeOwnAccount(user.id);
    expect(purgeResult.ok).toBe(false);
    if (!purgeResult.ok) expect(purgeResult.code).toBe(ACCOUNT_ERRORS.notPersonalSpace);
  });
});
