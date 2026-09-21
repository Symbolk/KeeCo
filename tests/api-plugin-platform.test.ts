import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { CordisPluginActivator } from '../apps/api/src/plugin-activator.js';
import { Context, type Plugin } from 'cordis';

/**
 * P10 batch 2 assembly: plugin platform REST surface behind the session
 * guard, Idempotency-Key header contract, expectedControlVersion CAS over
 * HTTP, and error-code mapping. Domain semantics live in
 * tests/plugin-platform.test.ts; this file proves the HTTP wiring.
 */

const DIGEST = `sha256:${'a'.repeat(64)}`;

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('plugin platform wiring without a database', () => {
  it('leaves routes unregistered and reports the component disabled', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/plugin-packages' })).statusCode).toBe(404);
    const status = (await built.app.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string }[];
    };
    expect(status.components.find((c) => c.id === 'plugin-platform')?.state).toBe('disabled');
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin platform wiring (PostgreSQL)', () => {
  async function appWithPlugins(options?: {
    pluginActivator?: import('@keeco/plugin-platform').PluginActivator;
  }): Promise<{
    server: FastifyInstance;
    cookie: (email: string) => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      await setup.query('TRUNCATE plugin_installations, plugin_packages CASCADE');
    } finally {
      await setup.end();
    }
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });
    // Round 23: buildApp's authorization plane reads the PostgreSQL
    // directory (PgIdentityStore + PgRoleDirectoryStore), not this injected
    // memory store — mirror the subjects so directory judgments see the
    // same facts (tenant anchor + role bindings).
    await mirrorDirectorySubjects(fileConfig.database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, {
      identity,
      ...(options?.pluginActivator ? { pluginActivator: options.pluginActivator } : {})
    });
    cleanup.push(() => built.app.close());
    const cookie = async (email: string): Promise<string> => {
      const login = await identity.login({
        email,
        password: email.startsWith('admin') ? 'admin-password-1' : 'member-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return { server: built.app, cookie };
  }

  it('gates every plugin path behind the session guard and admin role', async () => {
    const { server, cookie } = await appWithPlugins();
    for (const url of ['/api/v1/plugin-packages', '/api/v1/plugin-installations']) {
      expect((await server.inject({ url })).statusCode, url).toBe(401);
    }
    const memberCookie = await cookie('member@example.com');
    expect(
      (await server.inject({ url: '/api/v1/plugin-packages', headers: { cookie: memberCookie } }))
        .statusCode
    ).toBe(403);
  });

  it('runs the full lifecycle over HTTP with idempotency and CAS', async () => {
    // Fixture activator: assembly confirmed without real modules (the Cordis
    // round-trip is covered by its own suite below).
    const { server, cookie } = await appWithPlugins({
      pluginActivator: { activate: async () => ({ release: async () => {} }) }
    });
    const adminCookie = await cookie('admin@example.com');

    const registered = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-packages',
      headers: { cookie: adminCookie },
      payload: {
        sourceNamespace: 'community',
        packageKey: 'weather',
        version: '1.0.0',
        digest: DIGEST,
        kind: 'tool',
        trust: 'trusted'
      }
    });
    expect(registered.statusCode).toBe(201);
    const packageId = (registered.json() as { data: { id: string } }).data.id;

    // Install requires the Idempotency-Key header (legacy contract).
    const noKey = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie },
      payload: { packageId, scopeKind: 'tenant' }
    });
    expect(noKey.statusCode).toBe(400);

    const install = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'http-install-1' },
      payload: { packageId, scopeKind: 'tenant' }
    });
    expect(install.statusCode).toBe(201);
    const installation = (install.json() as { data: Record<string, unknown> }).data;
    expect(installation['observedState']).toBe('installed_disabled');

    // Replay: same header returns the same record with 200.
    const replay = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'http-install-1' },
      payload: { packageId, scopeKind: 'tenant' }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { data: { id: string } }).data.id).toBe(installation['id']);

    // CAS: stale expectedControlVersion → 409.
    const stale = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: installation['id'], expectedControlVersion: 99 }
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as { error: { code: string } }).error.code).toBe(
      'plugin_control_version_conflict'
    );

    const enabled = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: installation['id'], expectedControlVersion: 1 }
    });
    expect(enabled.statusCode).toBe(200);
    expect((enabled.json() as { data: Record<string, unknown> }).data['observedState']).toBe(
      'active'
    );

    const uninstalled = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/uninstall',
      headers: { cookie: adminCookie },
      payload: { id: installation['id'], expectedControlVersion: 2, reason: 'done testing' }
    });
    expect(uninstalled.statusCode).toBe(200);
    const tombstone = (uninstalled.json() as { data: Record<string, unknown> }).data;
    expect(tombstone['observedState']).toBe('tombstoned');
    expect(tombstone['revokeReason']).toBe('done testing');

    // The tombstone stays listed (audit); a missing id 404s.
    const listed = await server.inject({
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie }
    });
    expect((listed.json() as { data: unknown[] }).data).toHaveLength(1);
    const missing = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: 'pi_missing', expectedControlVersion: 1 }
    });
    expect(missing.statusCode).toBe(404);
  });

  it('maps dependency and trust failures to the documented statuses', async () => {
    const { server, cookie } = await appWithPlugins();
    const adminCookie = await cookie('admin@example.com');
    const orphan = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-packages',
      headers: { cookie: adminCookie },
      payload: {
        sourceNamespace: 'community',
        packageKey: 'orphan',
        version: '1.0.0',
        digest: DIGEST,
        kind: 'tool',
        dependencies: [{ sourceNamespace: 'community', packageKey: 'ghost', version: '9.9.9' }]
      }
    });
    const orphanId = (orphan.json() as { data: { id: string } }).data.id;
    const blocked = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'dep-block-1' },
      payload: { packageId: orphanId, scopeKind: 'tenant' }
    });
    expect(blocked.statusCode).toBe(422);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe(
      'plugin_dependency_missing'
    );

    const untrusted = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-packages',
      headers: { cookie: adminCookie },
      payload: {
        sourceNamespace: 'community',
        packageKey: 'sketchy',
        version: '1.0.0',
        digest: `sha256:${'b'.repeat(64)}`,
        kind: 'tool'
      }
    });
    const untrustedId = (untrusted.json() as { data: { id: string } }).data.id;
    const installed = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'untrusted-1' },
      payload: { packageId: untrustedId, scopeKind: 'tenant' }
    });
    const untrustedInstallation = (installed.json() as { data: { id: string } }).data.id;
    const denied = await server.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: untrustedInstallation, expectedControlVersion: 1 }
    });
    expect(denied.statusCode).toBe(403);
    expect((denied.json() as { error: { code: string } }).error.code).toBe(
      'plugin_untrusted_activation'
    );
  });
});

describePg('plugin activation through the real Cordis assembly (PostgreSQL)', () => {
  it('enable applies the allow-listed module via Context.plugin; disable disposes it', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      await setup.query('TRUNCATE plugin_installations, plugin_packages CASCADE');
    } finally {
      await setup.end();
    }
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });
    // Round 23: mirror the injected subjects into the PG directory the
    // authorization plane inside buildApp reads.
    await mirrorDirectorySubjects(fileConfig.database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });

    // A fixture first-party module with observable lifecycle side effects,
    // activated through the REAL Cordis runtime (official Context.plugin).
    const flags = { applied: 0, disposed: 0 };
    const fixturePlugin: Plugin = {
      name: 'cordis-fixture',
      apply(scope) {
        scope.effect(() => {
          flags.applied += 1;
          return () => {
            flags.disposed += 1;
          };
        }, 'cordis-fixture-lifecycle');
      }
    };
    const cordisRoot = new Context();
    const activator = new CordisPluginActivator(cordisRoot, {
      'community/cordis-echo@1.0.0': fixturePlugin
    });
    const built = await buildApp(config, { identity, pluginActivator: activator });
    cleanup.push(() => built.app.close());
    const login = await identity.login({
      email: 'admin@example.com',
      password: 'admin-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const adminCookie = `${config.identity.cookieName}=${login.sessionToken}`;

    const registered = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-packages',
      headers: { cookie: adminCookie },
      payload: {
        sourceNamespace: 'community',
        packageKey: 'cordis-echo',
        version: '1.0.0',
        digest: DIGEST,
        kind: 'tool',
        trust: 'trusted'
      }
    });
    const packageId = (registered.json() as { data: { id: string } }).data.id;
    const installed = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'cordis-1' },
      payload: { packageId, scopeKind: 'tenant' }
    });
    const installation = (installed.json() as { data: { id: string } }).data.id;

    const enabled = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: installation, expectedControlVersion: 1 }
    });
    expect(enabled.statusCode).toBe(200);
    expect(flags).toEqual({ applied: 1, disposed: 0 });

    const disabled = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/disable',
      headers: { cookie: adminCookie },
      payload: { id: installation, expectedControlVersion: 2 }
    });
    expect(disabled.statusCode).toBe(200);
    // Cordis ran the scope disposal before the state moved.
    expect(flags).toEqual({ applied: 1, disposed: 1 });

    // A trusted package without a registry entry fails closed: 502 + failed row.
    const unknown = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-packages',
      headers: { cookie: adminCookie },
      payload: {
        sourceNamespace: 'community',
        packageKey: 'no-module',
        version: '1.0.0',
        digest: `sha256:${'c'.repeat(64)}`,
        kind: 'tool',
        trust: 'trusted'
      }
    });
    const unknownId = (unknown.json() as { data: { id: string } }).data.id;
    const unknownInstall = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie, 'idempotency-key': 'cordis-2' },
      payload: { packageId: unknownId, scopeKind: 'tenant' }
    });
    const unknownInstallation = (unknownInstall.json() as { data: { id: string } }).data.id;
    const failed = await built.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-installations/enable',
      headers: { cookie: adminCookie },
      payload: { id: unknownInstallation, expectedControlVersion: 1 }
    });
    expect(failed.statusCode).toBe(502);
    expect((failed.json() as { error: { code: string } }).error.code).toBe(
      'plugin_activation_failed'
    );
    const listed = await built.app.inject({
      url: '/api/v1/plugin-installations',
      headers: { cookie: adminCookie }
    });
    const rows = (listed.json() as { data: Record<string, unknown>[] }).data;
    expect(rows.find((r) => r['id'] === unknownInstallation)?.['observedState']).toBe('failed');
    expect(flags.applied).toBe(1); // no phantom activation
  });
});
