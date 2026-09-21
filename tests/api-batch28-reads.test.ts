import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 28 contract: the final nine formerly-pending migration reads —
 * collaboration read projections (activity trace / resource / resource
 * history / usage), matter impact + message assignments, the matter update
 * GET boundary, the self-gateway gemini generateContent template, and the
 * sandbox service workspace launch target. Planes that are not composed
 * answer honest empty-true projections or explicit 4xx/503 boundaries; usage
 * counts REAL outer runs. No response fabricates records.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('batch 28 read projections and honest boundaries (PostgreSQL + identity)', () => {
  it('serves every formerly-pending surface with its exact contract', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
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
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const login = await identity.login({
      email: 'member@example.com',
      password: 'member-password-1',
      ip: null,
      userAgent: null,
      rememberMe: false
    });
    if (!login.ok) throw new Error('test login failed');
    const authed = { cookie: `${config.identity.cookieName}=${login.sessionToken}` };

    const collaborationId = 'col_contract_1';

    const activities = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/collaboration-activities?collaborationId=${collaborationId}&runId=run_1&limit=50`,
      headers: authed
    });
    expect(activities.statusCode).toBe(200);
    expect(activities.json()).toEqual({ activities: [], nextBefore: 0, hasMore: false });

    const resources = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/collaboration-resources?collaborationId=${collaborationId}&kind=artifact&offset=0&limit=100`,
      headers: authed
    });
    expect(resources.statusCode).toBe(200);
    expect(resources.json()).toEqual({ data: [], hasMore: false, total: 0 });

    const history = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/collaboration-resource-history?collaborationId=${collaborationId}&resourceId=res_1`,
      headers: authed
    });
    expect(history.statusCode).toBe(200);
    expect(history.json()).toEqual({ data: [] });

    const usage = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/collaboration-usage?collaborationId=${collaborationId}`,
      headers: authed
    });
    expect(usage.statusCode).toBe(200);
    expect(usage.json()).toEqual({
      collaborationId,
      tokens: 0,
      costMicros: 0,
      runsCount: expect.any(Number)
    });

    const impact = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/matter-impact?matterId=matter_x&affectedKey=k1`,
      headers: authed
    });
    expect(impact.statusCode).toBe(200);
    expect(impact.json()).toEqual({ data: [] });

    const assignments = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/matter-message-assignments?collaborationId=${collaborationId}`,
      headers: authed
    });
    expect(assignments.statusCode).toBe(200);
    expect(assignments.json()).toEqual({ data: [] });

    const updateGet = await built.app.inject({
      method: 'GET',
      url: '/api/self/v1/matter/update',
      headers: authed
    });
    expect(updateGet.statusCode).toBe(405);
    expect((updateGet.json() as { error: { code: string } }).error.code).toBe('method_not_allowed');

    const geminiGet = await built.app.inject({
      method: 'GET',
      url: '/api/self/v1/gateway/models/gemini-pro:generateContent',
      headers: authed
    });
    expect(geminiGet.statusCode).toBe(405);
    const geminiPost = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/gateway/models/gemini-pro:generateContent',
      headers: authed,
      payload: { contents: [] }
    });
    expect(geminiPost.statusCode).toBe(503);
    expect((geminiPost.json() as { error: { code: string } }).error.code).toBe(
      'gateway_protocol_unavailable'
    );

    for (const variant of [
      '/api/self/v1/workspace/sandboxes/sbx_1/services/office/?tid=tenant-1',
      '/api/self/v1/workspace/sandboxes/sbx_1/services/office/scope-value',
      '/api/self/v1/workspace/sandboxes/sbx_1/services/office'
    ]) {
      const sandbox = await built.app.inject({ method: 'GET', url: variant, headers: authed });
      expect(sandbox.statusCode).toBe(503);
      expect((sandbox.json() as { error: { code: string } }).error.code).toBe(
        'sandbox_service_unavailable'
      );
    }

    const anonymous = await built.app.inject({
      method: 'GET',
      url: `/api/self/v1/collaboration-usage?collaborationId=${collaborationId}`
    });
    expect(anonymous.statusCode).toBe(401);
  });
});
