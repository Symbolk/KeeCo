import { afterEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities,
  type RunRecord
} from '@keeco/agent-runtime';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';
import { registerRunRoutes } from '../apps/api/src/runs.js';
import { createPlatformRuntime } from '../apps/api/src/runtime.js';

/**
 * E01 milestone 1 — resource scope on the mutating run routes. The read
 * routes (GET / events / checkpoints) always scoped responses to the
 * configured tenant/workspace; cancel and rewind used to act on any run id.
 * These counterexamples run the REAL routes over the REAL service and ledger:
 * rejections must leave zero ledger state change (status, generation, events,
 * checkpoints) and zero cancel/rewind side effects.
 *
 * Cross-scope rows are seeded through the store port directly — the public
 * API can only ever create in-scope runs, which is exactly why a seeded
 * foreign row is the honest way to probe the guard.
 */

const SCOPE = { tenantId: 'local', workspaceId: 'default' };

const cleanup: (() => Promise<unknown>)[] = [];

interface Harness {
  app: FastifyInstance;
  store: InMemoryRunStore;
  service: AgentRunService;
}

async function routes(): Promise<Harness> {
  const runtime = await createPlatformRuntime(64);
  cleanup.push(() => runtime.close());
  const store = new InMemoryRunStore();
  const service = new AgentRunService({
    store,
    targets: [new LocalTrustedTarget(new EchoModelAdapter(), builtinTestCapabilities())],
    authority: 'scope-test',
    scope: SCOPE
  });
  const app = Fastify({ logger: false });
  registerRunRoutes(app, {
    service,
    store,
    scope: SCOPE,
    monitor: runtime.monitor,
    kickExecution: () => undefined
  });
  return { app, store, service };
}

/** A pending→running run with an initial checkpoint, in an arbitrary scope. */
async function seedRun(
  store: InMemoryRunStore,
  scope: { tenantId: string; workspaceId: string },
  key: string
): Promise<{ run: RunRecord; checkpointId: string }> {
  const submitted = await store.submitRun({
    runId: `run_${key}`,
    taskId: `task_${key}`,
    ...scope,
    authority: 'scope-test',
    idempotencyKey: `idem-${key}`,
    idempotencyDigest: `digest-${key}`,
    prompt: `foreign run ${key}`,
    tools: [],
    budget: { maxCalls: 4, maxAttemptsPerCall: 2, runDeadlineMs: 600_000 },
    binding: null,
    principal: null,
    history: null,
    now: new Date()
  });
  if (submitted.outcome !== 'created') throw new Error('seed run failed');
  const checkpoint = await store.saveCheckpoint({
    id: `cp_${key}`,
    runId: submitted.run.id,
    generation: 1,
    state: null,
    reason: 'initial',
    now: new Date()
  });
  const running = await store.advanceDriver(
    submitted.run.id,
    0,
    { status: 'running', driverState: null, event: { type: 'run.started', payload: {} } },
    new Date()
  );
  if (!running) throw new Error('seed advance failed');
  return { run: running, checkpointId: checkpoint.id };
}

/** Ledger fingerprint: every field a cancel or rewind could possibly touch. */
async function fingerprint(store: InMemoryRunStore, runId: string) {
  const run = await store.getRun(runId);
  expect(run).not.toBeNull();
  const events = await store.listEvents(runId, 0, 1_000);
  const checkpoints = await store.listCheckpoints(runId);
  return {
    status: run!.status,
    leaseGeneration: run!.leaseGeneration,
    driverVersion: run!.driverVersion,
    updatedAt: run!.updatedAt.toISOString(),
    usage: run!.usage,
    barrier: run!.barrier,
    eventCount: events.events.length,
    eventHead: events.head,
    checkpointCount: checkpoints.length
  };
}

describe('run API resource scope (cancel/rewind)', () => {
  afterEach(async () => {
    for (const close of cleanup.splice(0).reverse()) await close();
  });

  it('rejects cancel on a cross-tenant run with zero ledger change', async () => {
    const { app, store } = await routes();
    cleanup.push(() => app.close());
    const { run: foreign } = await seedRun(
      store,
      { tenantId: 'other-tenant', workspaceId: 'default' },
      'xtenant01'
    );
    const before = await fingerprint(store, foreign.id);
    const response = await app.inject({ method: 'POST', url: `/api/v1/runs/${foreign.id}/cancel` });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('RUN_NOT_FOUND');
    expect(await fingerprint(store, foreign.id)).toEqual(before);
  });

  it('rejects cancel on a cross-workspace run with zero ledger change', async () => {
    const { app, store } = await routes();
    cleanup.push(() => app.close());
    const { run: foreign } = await seedRun(
      store,
      { tenantId: 'local', workspaceId: 'other-ws' },
      'xws000001'
    );
    const before = await fingerprint(store, foreign.id);
    const response = await app.inject({ method: 'POST', url: `/api/v1/runs/${foreign.id}/cancel` });
    expect(response.statusCode).toBe(404);
    // Reads reject identically — the mutating guard matches the read guard.
    const read = await app.inject({ url: `/api/v1/runs/${foreign.id}` });
    expect(read.statusCode).toBe(404);
    expect(await fingerprint(store, foreign.id)).toEqual(before);
  });

  it('rejects rewind on cross-tenant and cross-workspace runs with zero ledger change', async () => {
    const { app, store } = await routes();
    cleanup.push(() => app.close());
    const crossTenant = await seedRun(
      store,
      { tenantId: 'other-tenant', workspaceId: 'default' },
      'rwt000001'
    );
    const crossWorkspace = await seedRun(
      store,
      { tenantId: 'local', workspaceId: 'other-ws' },
      'rww000001'
    );
    for (const { run, checkpointId } of [crossTenant, crossWorkspace]) {
      const before = await fingerprint(store, run.id);
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/runs/${run.id}/rewind`,
        payload: { checkpointId }
      });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('RUN_NOT_FOUND');
      // No generation bump, no barrier, no new events, no checkpoint changes.
      expect(await fingerprint(store, run.id)).toEqual(before);
    }
  });

  it('still cancels and rewinds within the allowed scope', async () => {
    const { app, store } = await routes();
    cleanup.push(() => app.close());
    // In-scope run stays running (the harness never dispatches its model call).
    const { run: own } = await seedRun(store, SCOPE, 'own00001');
    const cancel = await app.inject({ method: 'POST', url: `/api/v1/runs/${own.id}/cancel` });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().outcome).toBe('canceled');
    // Rewind needs a non-terminal run: seed a second one.
    const { run: second, checkpointId } = await seedRun(store, SCOPE, 'own20001');
    const rewind = await app.inject({
      method: 'POST',
      url: `/api/v1/runs/${second.id}/rewind`,
      payload: { checkpointId }
    });
    expect(rewind.statusCode).toBe(200);
    expect(rewind.json().outcome).toBe('rewound');
    expect((await store.getRun(second.id))!.leaseGeneration).toBeGreaterThan(1);
  });

  it('rejects unauthenticated cancel/rewind once identity is active, with zero run effect', async () => {
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'scope@example.com',
      displayName: 'Scope User',
      password: 'scope-password-1'
    });
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }), {
      identity
    });
    cleanup.push(() => built.app.close());
    const server = built.app;
    const login = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'scope@example.com', password: 'scope-password-1' }
    });
    const cookie = (login.headers['set-cookie'] as string[] | string).toString().split(';')[0]!;
    // E01 round-4: this deployment has identity but no database model catalog,
    // so even an AUTHENTICATED submission is refused (missing_service) — no
    // run enters the ledger, and the mutating routes keep nothing to touch.
    const submitted = await server.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie },
      payload: { idempotencyKey: 'scope-auth-0001', prompt: 'guarded run' }
    });
    expect(submitted.statusCode).toBe(503);
    expect(submitted.json().error.code).toBe('RUN_REFUSED');
    const listed = await server.inject({ url: '/api/v1/runs', headers: { cookie } });
    expect(listed.json().runs).toEqual([]);

    // No session at all: both mutating routes answer the session envelope
    // BEFORE any handler runs — the guard fires regardless of the run id.
    for (const url of [
      '/api/v1/runs/run_missing0001/cancel',
      '/api/v1/runs/run_missing0001/rewind'
    ]) {
      const denied = await server.inject({
        method: 'POST',
        url,
        ...(url.endsWith('rewind') ? { payload: { checkpointId: 'cp_any' } } : {})
      });
      expect(denied.statusCode).toBe(401);
      expect(denied.json().error.code).toBe('E100002');
    }
    // Zero run effect is total: the ledger still holds nothing.
    const after = await server.inject({ url: '/api/v1/runs', headers: { cookie } });
    expect(after.json().runs).toEqual([]);
  });
});
