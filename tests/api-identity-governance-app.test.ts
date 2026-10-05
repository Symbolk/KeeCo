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
 * P01b/P01c production wiring of the identity governance surfaces: the six
 * legacy service-account routes (C1 identity accounts + C2 governed keys,
 * gated api.manage) and the two legacy identity routes (roles-governance
 * gated workspace.access, user role replacement gated user.create). Without
 * a database the routes stay unregistered (honest 404); with the PostgreSQL
 * assembly they sit behind the session guard and an ungranted session is
 * denied 403 by the fail-closed permission authority. Domain semantics live
 * in tests/gateway-service-accounts*.test.ts and
 * tests/identity-authorization*.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const ENDPOINTS = [
  { method: 'GET', url: '/api/v1/service-accounts/governance' },
  { method: 'POST', url: '/api/v1/service-accounts' },
  { method: 'POST', url: '/api/v1/service-accounts/update?id=sa-1' },
  { method: 'POST', url: '/api/v1/service-accounts/api-keys?id=sa-1' },
  { method: 'POST', url: '/api/v1/service-accounts/api-keys/rotate?id=key-1' },
  { method: 'POST', url: '/api/v1/service-accounts/api-keys/delete?id=key-1' },
  { method: 'GET', url: '/api/v1/identity/roles-governance' },
  { method: 'POST', url: '/api/v1/users/roles/update?id=usr-1' }
] as const;

describe('identity governance wiring without a database', () => {
  it('leaves all routes unregistered (honest 404)', async () => {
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

describePg('identity governance wiring (PostgreSQL + session identity)', () => {
  it('guards the surfaces behind the session and fail-closed permissions', async () => {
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
      email: `governance-${runId}@example.com`,
      displayName: 'Governance User',
      password: 'governance-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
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
      email: `governance-${runId}@example.com`,
      password: 'governance-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    for (const endpoint of ENDPOINTS) {
      const response = await built.app.inject({
        method: endpoint.method,
        url: endpoint.url,
        headers: { cookie },
        ...(endpoint.method === 'GET' ? {} : { payload: {} })
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().status).toBe(403);
    }

    // Distinct legacy codes per gate: api.manage for the service-account
    // surface, the plain forbidden problem for the identity routes.
    const governance = await built.app.inject({
      url: '/api/v1/service-accounts/governance',
      headers: { cookie }
    });
    expect(governance.json().code).toBe('api_manage_required');
    const roles = await built.app.inject({
      url: '/api/v1/identity/roles-governance',
      headers: { cookie }
    });
    expect(roles.json().code).toBe('forbidden');
  });
});
