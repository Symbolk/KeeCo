import { afterEach, expect, it } from 'vitest';
import Fastify from 'fastify';
import { Context } from 'cordis';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  EchoModelAdapter
} from '@keeco/agent-runtime';
import { MonitorService } from '@keeco/monitor';
import { buildApp } from '../apps/api/src/app.js';
import { registerRunRoutes } from '../apps/api/src/runs.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const identity = () =>
  new IdentityService({
    store: new InMemoryIdentityStore(),
    tenantId: 'local',
    sessionTtlMs: 3600000,
    rememberMeTtlMs: 3600000,
    throttle: new LoginThrottle({ maxAttempts: 10, lockoutMs: 60000 })
  });

it('registers personal collaborations in their tenant and isolates every native read', async () => {
  const auth = identity();
  const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
    identity: auth
  });
  cleanup.push(() => built.app.close());
  const register = async (email: string) => {
    const result = await auth.registerPersonalAccount({
      email,
      password: 'personal-password-123',
      ip: null,
      userAgent: null
    });
    if (!result.ok) throw new Error(result.message);
    return result;
  };
  const a = await register('isolation-a@example.test');
  const b = await register('isolation-b@example.test');
  const cookie = (token: string) => `${configSchema.parse({}).identity.cookieName}=${token}`;
  const created = await built.app.inject({
    method: 'POST',
    url: '/api/v1/collaborations',
    headers: { cookie: cookie(a.sessionToken) },
    payload: { kind: 'group', purpose: 'general', title: 'private', ownerId: a.user.id }
  });
  expect(created.statusCode).toBe(201);
  const record = created.json().collaboration;
  expect(record.tenantId).toBe(a.user.tenantId);
  const base = `/api/v1/collaborations/${record.collaborationId}`;
  for (const suffix of ['', '/messages', '/participants', '/events', '/events/stream']) {
    const denied = await built.app.inject({
      url: base + suffix,
      headers: { cookie: cookie(b.sessionToken) }
    });
    expect(denied.statusCode, suffix).toBe(404);
  }
  const otherList = await built.app.inject({
    url: '/api/v1/collaborations',
    headers: { cookie: cookie(b.sessionToken) }
  });
  expect(otherList.json().collaborations).toEqual([]);
  const ownList = await built.app.inject({
    url: '/api/v1/collaborations',
    headers: { cookie: cookie(a.sessionToken) }
  });
  expect(ownList.json().collaborations).toHaveLength(1);
});

it('does not shadow a personal password with an organization account of the same email', async () => {
  const auth = identity();
  await auth.createUser({
    email: 'both@example.test',
    displayName: 'Org',
    password: 'org-password-123',
    roles: ['tenant_admin']
  });
  const personal = await auth.registerPersonalAccount({
    email: 'both@example.test',
    password: 'personal-password-123',
    ip: null,
    userAgent: null
  });
  expect(personal.ok).toBe(true);
  const result = await auth.login({
    email: 'both@example.test',
    password: 'personal-password-123',
    ip: null,
    userAgent: null
  });
  expect(result.ok).toBe(true);
  if (personal.ok && result.ok) expect(result.user.id).toBe(personal.user.id);
  const org = await auth.login({
    email: 'both@example.test',
    password: 'org-password-123',
    ip: null,
    userAgent: null
  });
  expect(org.ok && org.user.tenantId).toBe('local');
});

it('scopes native run lists, detail, events and mutations by tenant and owner', async () => {
  const store = new InMemoryRunStore();
  const scope = { tenantId: 'personal-a', workspaceId: 'default' };
  const service = new AgentRunService({
    store,
    scope,
    principalScope: true,
    targets: [new LocalTrustedTarget(new EchoModelAdapter(), [])],
    authority: 'local',
    workerId: 'test-worker',
    leaseTtlMs: 30000
  });
  const principal = (tenantId: string, id: string) => ({
    tenantId,
    workspaceId: 'default',
    subject: { kind: 'user' as const, id },
    source: 'http-session' as const,
    delegatedBy: null
  });
  const submitted = await service.submit(
    { idempotencyKey: 'isolation-run-1', prompt: 'private' },
    { principal: principal('personal-a', 'owner') }
  );
  if (submitted.outcome !== 'created') throw new Error('submit failed');
  const app = Fastify();
  cleanup.push(() => app.close());
  registerRunRoutes(app, {
    service,
    store,
    scope,
    monitor: new MonitorService(new Context(), { capacity: 32 }),
    kickExecution: () => {},
    principalOf: (request) =>
      principal(String(request.headers['x-tenant']), String(request.headers['x-user']))
  });
  for (const headers of [
    { 'x-tenant': 'personal-b', 'x-user': 'other' },
    { 'x-tenant': 'personal-a', 'x-user': 'other' }
  ]) {
    expect((await app.inject({ url: '/api/v1/runs', headers })).json().runs).toEqual([]);
    const base = `/api/v1/runs/${submitted.run.id}`;
    for (const suffix of ['', '/events', '/checkpoints'])
      expect((await app.inject({ url: base + suffix, headers })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: base + '/cancel', headers })).statusCode).toBe(
      404
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: base + '/rewind',
          headers,
          payload: { checkpointId: 'any-checkpoint' }
        })
      ).statusCode
    ).toBe(404);
  }
  expect((await store.getRun(submitted.run.id))?.status).toBe('running');
  const personal = await service.submit(
    { idempotencyKey: 'isolation-run-1', prompt: 'other tenant' },
    { principal: principal('personal-b', 'other') }
  );
  expect(personal.outcome).toBe('created');
  if (personal.outcome === 'created') expect(personal.run.tenantId).toBe('personal-b');
});
