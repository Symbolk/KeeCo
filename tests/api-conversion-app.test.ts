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
 * P21e production wiring of the conversion surface: without a database the
 * routes stay unregistered (honest 404). With the PostgreSQL assembly the
 * self scope sits behind the session guard, the runtime scope additionally
 * gates on the agent.manage directory permission (a session without the
 * grant is denied 403), and an authenticated owner lists/reads through the
 * real PG store. Domain semantics live in tests/api-conversion.test.ts,
 * tests/conversion.test.ts and tests/conversion-e2e.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('conversion wiring without a database', () => {
  it('leaves both scopes unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const url of [
      '/api/self/v1/conversion-jobs',
      '/api/runtime/v1/conversion-jobs',
      '/api/self/v1/conversion-jobs/cancel'
    ]) {
      expect((await built.app.inject({ method: 'POST', url })).statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('conversion wiring (PostgreSQL + session identity)', () => {
  it('guards both scopes and serves owner reads through the real store', async () => {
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
      email: `conversion-${runId}@example.com`,
      displayName: 'Conversion User',
      password: 'conversion-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    for (const url of ['/api/self/v1/conversion-jobs', '/api/runtime/v1/conversion-jobs']) {
      const denied = await built.app.inject({ url });
      expect(denied.statusCode).toBe(401);
      expect(denied.json().error.code).toBe('E100002');
    }

    const login = await identity.login({
      email: `conversion-${runId}@example.com`,
      password: 'conversion-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    const listed = await built.app.inject({
      url: '/api/self/v1/conversion-jobs',
      headers: { cookie }
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual({ data: [] });

    const missing = await built.app.inject({
      url: '/api/self/v1/conversion-jobs/detail?id=job-does-not-exist',
      headers: { cookie }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe('conversion_job_not_found');

    const runtimeDenied = await built.app.inject({
      url: '/api/runtime/v1/conversion-jobs',
      headers: { cookie }
    });
    expect(runtimeDenied.statusCode).toBe(403);
    expect(runtimeDenied.json().code).toBe('conversion_runtime_unbound');
  });
});
