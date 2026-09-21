import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * Plugin Market slice 1 — the ported source-policy surface: without a
 * database the routes stay unregistered (honest 404); with the PostgreSQL
 * assembly they sit behind the session guard and the legacy tenant.manage
 * gate. An authorized tenant manager sees the default registry policy
 * (community enabled, revision 0), performs the exact legacy CAS sequence
 * (insert from revision 0, bump from revision n, conflict on replays), and
 * unknown sources answer the legacy 400 problem code.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('plugin market sources wiring without a database', () => {
  it('leaves the surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/plugin-market/sources' })).statusCode).toBe(404);
    expect(
      (await built.app.inject({ method: 'POST', url: '/api/v1/plugin-market/sources/policy' }))
        .statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin market sources (PostgreSQL + session identity)', () => {
  it('serves the registry defaults and the legacy CAS sequence', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    const runId = randomBytes(4).toString('hex');
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      // The authorization plane reads PostgreSQL: give the injected session
      // subject a real directory row. tenant.manage follows the KeeCo
      // matrix (0040): system_admin/license_admin/platform_operator hold it
      // — tenant_admin deliberately does not.
      const identity = new IdentityService({
        store: new InMemoryIdentityStore(),
        tenantId: 'local',
        sessionTtlMs: 8 * 3_600_000,
        rememberMeTtlMs: 30 * 86_400_000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
      });
      const admin = await identity.createUser({
        email: `market-${runId}@example.com`,
        displayName: 'Market Admin',
        password: 'market-password-1'
      });
      const drop = createPool(fileConfig.database, () => {});
      try {
        await drop.query(
          `INSERT INTO identity_users (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
           VALUES ($1, 'local', $2, 'Market Admin', 'active', '[]', '!', now(), now())`,
          [admin.id, `market-${runId}@example.com`]
        );
        await drop.query(
          `INSERT INTO identity_user_roles (user_id, role_id)
           SELECT $1, r.id FROM identity_roles r WHERE r.code = 'system_admin'`,
          [admin.id]
        );
        await drop.query(`DELETE FROM plugin_source_policies WHERE tenant_id = 'local'`);
      } finally {
        await drop.end();
      }
      const config = configSchema.parse({
        logging: { level: 'silent' },
        database: fileConfig.database
      });
      const built = await buildApp(config, { identity });
      cleanup.push(async () => {
        await built.app.close();
        const purge = createPool(fileConfig.database!, () => {});
        try {
          await purge.query(`DELETE FROM plugin_source_policies WHERE tenant_id = 'local'`);
          await purge.query(`DELETE FROM identity_user_roles WHERE user_id = $1`, [admin.id]);
          await purge.query(`DELETE FROM identity_users WHERE id = $1`, [admin.id]);
        } finally {
          await purge.end();
        }
      });

      const denied = await built.app.inject({ url: '/api/v1/plugin-market/sources' });
      expect(denied.statusCode).toBe(401);
      expect(denied.json().error.code).toBe('E100002');

      const login = await identity.login({
        email: `market-${runId}@example.com`,
        password: 'market-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

      // Registry default: the community source, enabled, revision 0, no
      // updatedBy/updatedAt (the legacy default policy).
      const defaults = await built.app.inject({
        url: '/api/v1/plugin-market/sources',
        headers: { cookie }
      });
      expect(defaults.statusCode).toBe(200);
      expect(defaults.json()).toEqual({
        items: [{ sourceId: 'community', enabled: true, revision: 0 }]
      });

      // Unknown source: the legacy invalid problem.
      const unknown = await built.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/sources/policy',
        headers: { cookie },
        payload: { sourceId: 'ghost', enabled: true, expectedRevision: 0 }
      });
      expect(unknown.statusCode).toBe(400);
      expect(unknown.json().code).toBe('plugin_market_invalid_request');

      // CAS sequence: insert from 0 → revision 1, bump from 1 → 2, replay
      // from 1 → conflict 409 with the legacy code.
      const first = await built.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/sources/policy',
        headers: { cookie },
        payload: { sourceId: 'community', enabled: false, expectedRevision: 0 }
      });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({ sourceId: 'community', enabled: false, revision: 1 });

      const replay = await built.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/sources/policy',
        headers: { cookie },
        payload: { sourceId: 'community', enabled: true, expectedRevision: 0 }
      });
      expect(replay.statusCode).toBe(409);
      expect(replay.json().code).toBe('plugin_source_policy_conflict');

      const bump = await built.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/sources/policy',
        headers: { cookie },
        payload: { sourceId: 'community', enabled: true, expectedRevision: 1 }
      });
      expect(bump.statusCode).toBe(200);
      expect(bump.json()).toMatchObject({ sourceId: 'community', enabled: true, revision: 2 });
      expect(bump.json().updatedBy).toBe(`user:${admin.id}`);

      const listed = await built.app.inject({
        url: '/api/v1/plugin-market/sources',
        headers: { cookie }
      });
      expect(listed.json().items[0]).toMatchObject({ sourceId: 'community', revision: 2 });
    } finally {
      await setup.end();
    }
  });
});
