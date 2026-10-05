import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 27 contract: the Prometheus query proxy routes the admin ops
 * hooks poll (`/prometheus/api/v1/query{,_range}`). No Prometheus sidecar
 * adapter is composed in this profile, so behind the session guard both
 * routes answer an honest 503 with a Prometheus-shaped error envelope
 * (status:error, errorType:unavailable) — never a fabricated result series.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('prometheus query proxy (PostgreSQL + identity)', () => {
  it('answers the honest 503 Prometheus envelope behind the session guard', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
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
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    for (const path of [
      '/prometheus/api/v1/query?query=up',
      `/prometheus/api/v1/query_range?query=up&start=${Date.now() - 60_000}&end=${Date.now()}&step=15`
    ]) {
      const anonymous = await built.app.inject({ method: 'GET', url: path });
      expect(anonymous.statusCode).toBe(401);

      const login = await identity.login({
        email: 'member@example.com',
        password: 'member-password-1',
        ip: null,
        userAgent: null,
        rememberMe: false
      });
      if (!login.ok) throw new Error('test login failed');
      const authed = await built.app.inject({
        method: 'GET',
        url: path,
        headers: { cookie: `${config.identity.cookieName}=${login.sessionToken}` }
      });
      expect(authed.statusCode).toBe(503);
      expect(authed.json()).toEqual({
        status: 'error',
        errorType: 'unavailable',
        error: expect.stringContaining('Prometheus')
      });
    }
  });
});
