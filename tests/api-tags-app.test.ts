import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P21a production wiring of the four legacy tag endpoints: without a
 * database the routes stay unregistered (honest 404); with the PostgreSQL
 * assembly they sit behind the session guard, and an authenticated session
 * without catalog grants is denied 403 by the fail-closed tenant authority —
 * the 403 (not 401) also proves the actor was mapped from the session
 * principal. Store and REST semantics live in tests/tags.test.ts,
 * tests/api-tags.test.ts and tests/tags-pg.integration.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const LEGACY_ENDPOINTS = [
  { method: 'POST', url: '/api/v1/tags/list', payload: {} },
  { method: 'POST', url: '/api/v1/tags', payload: { label: 'Probe' } },
  { method: 'POST', url: '/api/v1/tags/update?id=aaaaaaaaaaaa', payload: { label: 'Probe-x' } },
  { method: 'POST', url: '/api/v1/tags/delete?id=aaaaaaaaaaaa', payload: {} }
] as const;

describe('tags wiring without a database', () => {
  it('leaves the legacy endpoints unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const endpoint of LEGACY_ENDPOINTS) {
      const response = await built.app.inject({ method: endpoint.method, url: endpoint.url });
      expect(response.statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('tags wiring (PostgreSQL + session identity)', () => {
  it('guards the legacy endpoints behind the session and fail-closed permissions', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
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
      email: `tags-${runId}@example.com`,
      displayName: 'Tag User',
      password: 'tag-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    for (const endpoint of LEGACY_ENDPOINTS) {
      const denied = await built.app.inject({ method: endpoint.method, url: endpoint.url });
      expect(denied.statusCode).toBe(401);
      expect(denied.json().error.code).toBe('E100002');
    }
    const login = await identity.login({
      email: `tags-${runId}@example.com`,
      password: 'tag-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
    for (const endpoint of LEGACY_ENDPOINTS) {
      const response = await built.app.inject({
        method: endpoint.method,
        url: endpoint.url,
        headers: { cookie },
        payload: endpoint.payload
      });
      expect(response.statusCode).toBe(403);
      const problem = response.json();
      expect(problem.status).toBe(403);
      expect(problem.code).toBe('platform_catalog_permission_required');
      expect(problem.requestId).toBeTruthy();
    }
  });
});
