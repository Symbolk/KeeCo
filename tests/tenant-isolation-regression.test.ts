import { afterEach, expect, it } from 'vitest';
import Fastify from 'fastify';
import { Context } from '@keeco/cordis';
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

it('keeps the retired collaboration surface tenant-uniform on the boundary (no leak, no lane)', async () => {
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
  // US11 slice (a): the v1 collaboration family resolves through the
  // session-backed compat layer, which needs the database. Cross-tenant
  // isolation of the LIVE surface (tenant-scoped resolve + membership gates)
  // is pinned by tests/api-collaborations.pg.test.ts; what this no-database
  // regression keeps proving is the boundary itself: neither tenant's cookie
  // extracts a different answer — the uniform refusal carries no per-tenant
  // existence information, and no lane answers as if it had data.
  // With identity wired the global guard owns the boundary first: an
  // anonymous caller gets the honest 401 before any route (auth precedes
  // availability on a protected prefix), never a peek at the 503 beneath.
  const anonymous = await built.app.inject({ url: '/api/v1/collaborations' });
  expect(anonymous.statusCode).toBe(401);
  expect(anonymous.json().error.code).toBe('E100002'); // the guard's auth-required envelope
  for (const token of [a.sessionToken, b.sessionToken]) {
    const list = await built.app.inject({
      url: '/api/v1/collaborations',
      headers: { cookie: cookie(token) }
    });
    expect(list.statusCode).toBe(503);
    expect(list.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
    const detail = await built.app.inject({
      url: '/api/v1/collaborations/colb_missing00',
      headers: { cookie: cookie(token) }
    });
    expect(detail.statusCode).toBe(503);
    expect(detail.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
    const create = await built.app.inject({
      method: 'POST',
      url: '/api/v1/collaborations',
      headers: { cookie: cookie(token) },
      payload: { kind: 'group', purpose: 'general', title: 'private', ownerId: 'whoever' }
    });
    expect(create.statusCode).toBe(503);
    expect(create.json().error.code).toBe('COLLABORATION_SURFACE_UNAVAILABLE');
  }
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
