import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { PLUGIN_SCHEMA } from '@keeco/imports';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P25 production wiring of the standard package surface: without a database
 * (or the artifact plane) the routes stay unregistered (honest 404). With the
 * PostgreSQL + artifacts assembly they sit behind the session guard, and an
 * authenticated session without the standard directory grant is denied 403
 * by the fail-closed standard authority. Package semantics live in
 * tests/agent-plugins-install*.test.ts and tests/api-standard-plugins.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const VALID_PACKAGE = {
  idempotencyKey: 'wiring-probe',
  files: [
    {
      path: 'plugin.json',
      contentBase64: Buffer.from(
        JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'wiring-probe-plugin', version: 'autumn' })
      ).toString('base64')
    }
  ]
};

const ENDPOINTS = [
  { method: 'POST', url: '/api/v1/standard-plugins/imports', payload: VALID_PACKAGE },
  {
    method: 'POST',
    url: '/api/v1/standard-plugins/installations',
    payload: { packageId: 'pkg-probe', idempotencyKey: 'wiring-probe' }
  },
  { method: 'GET', url: '/api/v1/standard-plugins/installations/inst-1', payload: null },
  {
    method: 'POST',
    url: '/api/v1/standard-plugins/installations/inst-1/enable',
    payload: { expectedControlVersion: 1 }
  }
] as const;

describe('standard plugin wiring without a database', () => {
  it('leaves the surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const endpoint of ENDPOINTS) {
      const response = await built.app.inject({ method: endpoint.method, url: endpoint.url });
      expect(response.statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('standard plugin wiring (PostgreSQL + artifacts + session identity)', () => {
  it('guards the surface behind the session and fail-closed standard authority', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    const blobDir = mkdtempSync(resolve(tmpdir(), 'keeco-standard-plugins-'));
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    cleanup.push(() => Promise.resolve(rmSync(blobDir, { recursive: true, force: true })));

    const runId = randomBytes(4).toString('hex');
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      // A persisted account without grants exercises the permission boundary.
      roles: [],
      email: `standard-${runId}@example.com`,
      displayName: 'Standard User',
      password: 'standard-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      artifacts: { directory: blobDir }
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    for (const endpoint of ENDPOINTS) {
      const denied = await built.app.inject({ method: endpoint.method, url: endpoint.url });
      expect(denied.statusCode).toBe(401);
      expect(denied.json().error.code).toBe('E100002');
    }

    const login = await identity.login({
      email: `standard-${runId}@example.com`,
      password: 'standard-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    // Imports, reads and lifecycle actions authorize FIRST: an ungranted
    // session is denied 403. Install resolves the target package first, so a
    // missing package answers not_found — which proves the surface reaches
    // the real PG store rather than an in-memory stand-in.
    for (const endpoint of ENDPOINTS) {
      const response = await built.app.inject({
        method: endpoint.method,
        url: endpoint.url,
        headers: { cookie },
        ...(endpoint.payload === null ? {} : { payload: endpoint.payload })
      });
      const isInstall = endpoint.url === '/api/v1/standard-plugins/installations';
      expect(response.statusCode).toBe(isInstall ? 404 : 403);
      expect(response.json().error.code).toBe(isInstall ? 'not_found' : 'unauthorized');
    }
  });
});
