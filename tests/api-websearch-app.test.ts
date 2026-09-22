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
 * P21b production wiring of the WebSearch surface: without database and
 * secrets.masterKey the routes stay unregistered (honest 404 — no plaintext
 * credential fallback). With the PostgreSQL assembly the session-profile
 * paths sit behind the session guard, the gateway profile authenticates
 * Bearer gateway keys itself (missing/bogus tokens fail closed into the
 * module 401), and an authenticated session without directory grants is
 * denied 403 by the fail-closed authorization port. Contract semantics live
 * in tests/websearch-http.test.ts and tests/websearch.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('websearch wiring without a database', () => {
  it('leaves every surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const url of [
      '/api/v1/websearch/policy',
      '/api/self/v1/websearch/search',
      '/api/gateway/v1/websearch/search'
    ]) {
      expect((await built.app.inject({ method: 'POST', url })).statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('websearch wiring (PostgreSQL + session identity)', () => {
  it('guards session paths, self-authenticates gateway keys and fails closed without grants', async () => {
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
      email: `websearch-${runId}@example.com`,
      displayName: 'Search User',
      password: 'search-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    const sessionGuarded = await built.app.inject({ url: '/api/v1/websearch/policy' });
    expect(sessionGuarded.statusCode).toBe(401);
    expect(sessionGuarded.json().error.code).toBe('E100002');

    const selfGuarded = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/websearch/search',
      payload: { query: 'probe' }
    });
    expect(selfGuarded.statusCode).toBe(401);
    expect(selfGuarded.json().error.code).toBe('E100002');

    for (const authorization of [undefined, 'Bearer lkdg_bogus']) {
      const gateway = await built.app.inject({
        method: 'POST',
        url: '/api/gateway/v1/websearch/search',
        ...(authorization ? { headers: { authorization } } : {}),
        payload: { query: 'probe' }
      });
      expect(gateway.statusCode).toBe(401);
      expect(gateway.json().error.code).toBe('authentication_error');
    }

    const login = await identity.login({
      email: `websearch-${runId}@example.com`,
      password: 'search-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    const policy = await built.app.inject({ url: '/api/v1/websearch/policy', headers: { cookie } });
    expect(policy.statusCode).toBe(403);
    expect(policy.json().error.code).toBe('policy_denied');

    const search = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/websearch/search',
      headers: { cookie },
      payload: { query: 'probe' }
    });
    expect(search.statusCode).toBe(403);
    expect(search.json().error.code).toBe('policy_denied');
  });
});
