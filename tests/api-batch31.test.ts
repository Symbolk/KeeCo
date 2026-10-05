import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 31 contract: the four endpoints that had no test locator —
 * browser RUM ingress, the legacy ASR stream channel, the automation-task
 * detail read boundary, and the v1 tenant model-specs mirror. The ASR
 * websocket route only matches upgrade requests (plain GET is a route
 * miss, 404); the upgrade handshake itself is live-verified by
 * scripts/acceptance/p19-live-batch31-remaining-faces.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('batch 31 gap-endpoint contracts (PostgreSQL + identity)', () => {
  it('serves rum ingress, automation detail boundary, model-specs mirror, and the asr-stream route miss', async () => {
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
    const login = await identity.login({
      email: 'member@example.com',
      password: 'member-password-1',
      ip: null,
      userAgent: null,
      rememberMe: false
    });
    if (!login.ok) throw new Error('test login failed');
    const authed = { cookie: `${config.identity.cookieName}=${login.sessionToken}` };

    const rum = await built.app.inject({
      method: 'POST',
      url: '/api/public/v1/telemetry/rum',
      payload: {
        app: 'app',
        release: '1.0.0',
        kind: 'web_vital',
        name: 'LCP',
        rating: 'good',
        value: 1200
      }
    });
    expect(rum.statusCode).toBe(202);
    expect(rum.json()).toEqual({ status: 'accepted' });

    const rumInvalid = await built.app.inject({
      method: 'POST',
      url: '/api/public/v1/telemetry/rum',
      payload: {
        app: 'app',
        release: '1.0.0',
        kind: 'web_vital',
        name: 'BOGUS',
        rating: 'good',
        value: 1200
      }
    });
    expect(rumInvalid.statusCode).toBe(400);
    expect((rumInvalid.json() as { error: { code: string } }).error.code).toBe(
      'rum_payload_invalid'
    );

    const detail = await built.app.inject({
      method: 'GET',
      url: '/api/v1/automation-tasks/detail?id=task_x',
      headers: authed
    });
    expect(detail.statusCode).toBe(404);
    expect((detail.json() as { error: { code: string } }).error.code).toBe(
      'automation_task_not_found'
    );

    const specs = await built.app.inject({
      method: 'GET',
      url: '/api/v1/model-specs',
      headers: authed
    });
    expect(specs.statusCode).toBe(200);
    for (const item of (specs.json() as { data: Array<Record<string, unknown>> })['data']) {
      expect(typeof item['id']).toBe('string');
      expect(typeof item['displayName']).toBe('string');
      expect(typeof item['baseModelName']).toBe('string');
      expect(typeof item['vendor']).toBe('string');
    }

    // The ASR stream is a websocket-only route: a plain GET is a route miss
    // (404), never a silent upgrade. The authenticated 101 handshake with
    // the tlaic.asr-stream.v1 subprotocol is live-verified by the batch 31
    // acceptance script.
    const asrStream = await built.app.inject({
      method: 'GET',
      url: '/api/self/v1/asr-stream',
      headers: authed
    });
    expect(asrStream.statusCode).toBe(404);
  });
});
