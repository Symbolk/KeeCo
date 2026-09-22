import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import {
  PluginToolFailure,
  registerPluginToolRoutes,
  type PluginToolInvocation,
  type PluginToolInvoker
} from '../apps/api/src/plugin-tools.js';
import type { SessionPrincipal } from '../apps/api/src/session-auth.js';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P14 batch 3 contract: POST /api/self/v1/plugins/{installation}/tools/{tool}
 * (legacy bootstrap/apihttp/plugin_tools.go) — session identity, path/input
 * validation, the flat {code} error envelope, PluginToolFailure passthrough
 * and Idempotency-Key forwarding. The invoker port is exercised with stubs;
 * production wiring leaves it unwired (bounded 503, no fabricated results).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const PRINCIPAL = {
  user: { tenantId: 'tenant-1', id: 'user-1' }
} as unknown as SessionPrincipal;

async function toolApp(invoker: PluginToolInvoker | null): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, maxParamLength: 256 });
  app.decorateRequest('sessionPrincipal', null);
  app.addHook('onRequest', async (request) => {
    if (request.headers['x-test-principal'] === 'yes') {
      request.sessionPrincipal = PRINCIPAL;
    }
  });
  registerPluginToolRoutes(app, { invoker });
  await app.ready();
  cleanup.push(() => app.close());
  return app;
}

const AUTHED = { 'x-test-principal': 'yes' } as const;

describe('plugin tool surface contract', () => {
  it('answers 401 unauthorized without a session principal', async () => {
    const app = await toolApp(null);
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ code: 'unauthorized' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 404 plugin_tool_not_found for invalid path values', async () => {
    const app = await toolApp(null);
    for (const url of [
      '/api/self/v1/plugins/inst-1/tools/my%20tool',
      '/api/self/v1/plugins/inst%20/tools/transact',
      '/api/self/v1/plugins/a%2Fb/tools/transact'
    ]) {
      const response = await app.inject({
        method: 'POST',
        url,
        headers: AUTHED,
        payload: { input: {} }
      });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: 'plugin_tool_not_found' });
    }
    // Deviation (recorded in P14.md): the Fastify router bounds params at 256
    // chars with a fail-closed 414 before the handler; the legacy handler
    // answered 404 plugin_tool_not_found for >256.
    const oversized = await app.inject({
      method: 'POST',
      url: `/api/self/v1/plugins/${'x'.repeat(300)}/tools/transact`,
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(oversized.statusCode).toBe(414);
  });

  it('answers 503 plugin_tool_unavailable when the invoker port is unwired', async () => {
    const app = await toolApp(null);
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 'plugin_tool_unavailable' });
  });

  it('rejects malformed bodies with 400 invalid_request', async () => {
    const calls: PluginToolInvocation[] = [];
    const invoker: PluginToolInvoker = {
      invokePluginTool: (invocation) => {
        calls.push(invocation);
        return Promise.resolve({ ok: true });
      }
    };
    const app = await toolApp(invoker);
    const post = (payload: unknown, headers: Record<string, string> = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/self/v1/plugins/inst-1/tools/transact',
        headers: { ...AUTHED, ...headers },
        payload: payload as string | object
      });
    expect((await post({})).statusCode).toBe(400); // input missing
    expect((await post({ input: null })).statusCode).toBe(400);
    expect((await post({ input: [1] })).statusCode).toBe(400);
    expect((await post({ input: 'text' })).statusCode).toBe(400);
    expect((await post({ input: {}, extra: 1 })).statusCode).toBe(400);
    const notJson = await post('not json', { 'content-type': 'application/json' });
    expect(notJson.statusCode).toBe(400);
    expect(notJson.json()).toEqual({ code: 'invalid_request' });
    const oversized = await post({ input: { pad: 'x'.repeat(2 * 1024 * 1024) } });
    expect(oversized.statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('forwards identity, decoded path values, input and the idempotency key', async () => {
    const calls: PluginToolInvocation[] = [];
    const app = await toolApp({
      invokePluginTool: (invocation) => {
        calls.push(invocation);
        return Promise.resolve({ result: { echoed: true } });
      }
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/transact',
      headers: { ...AUTHED, 'idempotency-key': 'req-7' },
      payload: { input: { documentId: 'doc-1' } }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { echoed: true } });
    expect(calls).toEqual([
      {
        tenantId: 'tenant-1',
        actorUserId: 'user-1',
        installationId: 'deployment:keeco.office.office',
        toolName: 'transact',
        idempotencyKey: 'req-7',
        input: { documentId: 'doc-1' }
      }
    ]);
  });

  it('accepts JSON bodies under any content type, like the legacy decoder', async () => {
    const app = await toolApp({
      invokePluginTool: () => Promise.resolve({ ok: true })
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      headers: { ...AUTHED, 'content-type': 'text/plain' },
      payload: JSON.stringify({ input: {} })
    });
    expect(response.statusCode).toBe(200);
  });

  it('passes PluginToolFailure status/code through and bounds everything else', async () => {
    const failures: unknown[] = [
      new PluginToolFailure(409, 'version_conflict'),
      new PluginToolFailure(403, 'denied'),
      new PluginToolFailure(422, 'invalid_tool'),
      new PluginToolFailure(200, 'not-an-http-error'),
      new Error('transport exploded')
    ];
    const expected: [number, string][] = [
      [409, 'version_conflict'],
      [403, 'denied'],
      [422, 'invalid_tool'],
      [503, 'plugin_tool_unavailable'],
      [503, 'plugin_tool_unavailable']
    ];
    const app = await toolApp({
      invokePluginTool: () => Promise.reject(failures.shift())
    });
    for (const [status, code] of expected) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/self/v1/plugins/inst-1/tools/transact',
        headers: AUTHED,
        payload: { input: {} }
      });
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ code });
    }
  });

  it('answers 503 when the invoker returns no payload', async () => {
    const app = await toolApp({
      invokePluginTool: () => Promise.resolve(undefined)
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      headers: AUTHED,
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 'plugin_tool_unavailable' });
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin tool wiring (PostgreSQL + identity)', () => {
  it('is session-guarded and answers the bounded 503 with the port unwired', async () => {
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

    const anonymous = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      payload: { input: {} }
    });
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
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      headers: { cookie: `${config.identity.cookieName}=${login.sessionToken}` },
      payload: { input: {} }
    });
    expect(authed.statusCode).toBe(503);
    expect(authed.json()).toEqual({ code: 'plugin_tool_unavailable' });
  });

  it('answers the legacy flat 401 in the trusted-local profile (no identity)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    const response = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/plugins/inst-1/tools/transact',
      payload: { input: {} }
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ code: 'unauthorized' });
  });
});
