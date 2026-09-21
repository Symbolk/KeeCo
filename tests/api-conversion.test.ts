import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  ConversionError,
  ConversionService,
  InMemoryConversionAuditLog,
  InMemoryConversionStore,
  MemoryConversionTransactor,
  sealExperience,
  type ConversionServiceDeps,
  type ExperienceSnapshot
} from '@keeco/conversion';
import { readFileSync } from 'node:fs';
import { registerConversionRoutes } from '../apps/api/src/conversion.js';

/**
 * P21e HTTP adapter tests: the legacy conversion-jobs surface on a standalone
 * Fastify instance with the in-memory domain stack — session-seam auth, the
 * strict 1 MiB JSON bodies, the legacy problem envelope, create/list/detail/
 * cancel/experience, and the runtime scope's agent.manage gate. Loopback only.
 */

const FIXED_NOW = new Date('2026-01-01T00:00:00Z');
const PRINCIPAL = 'tenant-1|user-1';

const experienceFixture = JSON.parse(
  readFileSync('tests/fixtures/conversion/experience-snapshot.json', 'utf8')
) as { input: Record<string, unknown>; expected: { id: string; digest: string } };

function sealedFixture(): ExperienceSnapshot {
  const input = experienceFixture.input as unknown as ExperienceSnapshot & {
    acceptance: { occurredAt: string };
  };
  return sealExperience({
    ...input,
    version: 0,
    id: '',
    digest: '',
    acceptance: { ...input.acceptance, occurredAt: new Date(input.acceptance.occurredAt) }
  } as unknown as ExperienceSnapshot);
}

const cleanup: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of cleanup.splice(0).reverse()) await app.close();
});

interface Harness {
  app: FastifyInstance;
  service: ConversionService;
  store: InMemoryConversionStore;
}

function makeHarness(
  depsOver: Partial<ConversionServiceDeps> = {},
  routeOver:
    | {
        authorizeRuntime?: (actor: {
          tenantId: string;
          userId: string;
        }) => Promise<'allow' | 'deny'>;
      }
    | 'absent' = 'absent'
): Harness {
  const store = new InMemoryConversionStore();
  const deps: ConversionServiceDeps = {
    store,
    transactor: new MemoryConversionTransactor(),
    audit: new InMemoryConversionAuditLog(),
    sources: null,
    experience: null,
    native: null,
    constructionAgents: {
      resolve: async () => ({
        agentId: 'agent-constructor',
        grantId: 'grant-1',
        route: '',
        bindingRef: ''
      })
    },
    collaboration: {
      start: async () => ({ collaborationId: 'col-1', runId: 'run-1' })
    },
    canceller: { cancel: async () => undefined },
    receipts: null,
    products: null,
    now: () => FIXED_NOW,
    newId: () => 'job-fixed-id',
    ...depsOver
  };
  const service = new ConversionService(deps);
  const app = Fastify({ logger: false });
  cleanup.push(app);
  registerConversionRoutes(app, {
    service,
    resolveActor: (request) => {
      const principal = request.headers['x-test-principal'];
      if (typeof principal !== 'string' || principal === '') return null;
      const [tenantId, userId] = principal.split('|');
      return { tenantId: tenantId ?? '', userId: userId ?? '' };
    },
    ...(routeOver === 'absent' ? {} : { authorizeRuntime: routeOver.authorizeRuntime })
  });
  return { app, service, store };
}

const createBody = {
  targetKind: 'agent',
  prompt: '把费用报销流程做成一个智能体'
};

describe('auth and the legacy problem envelope', () => {
  it('rejects anonymous callers on every route with the legacy envelope', async () => {
    const { app } = makeHarness();
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      payload: createBody
    });
    expect(response.statusCode).toBe(401);
    const body = response.json();
    expect(body).toMatchObject({
      type: 'about:blank',
      status: 401,
      code: 'authentication_required'
    });
    expect(body.detail).toContain('[authentication_required]');
    expect(body.error).toBe(body.detail);
    expect(typeof body.requestId).toBe('string');
    for (const url of [
      '/api/self/v1/conversion-jobs',
      '/api/self/v1/conversion-jobs/detail?id=x',
      '/api/self/v1/conversion-jobs/experience?matterId=m'
    ]) {
      expect((await app.inject({ url })).statusCode).toBe(401);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/conversion-jobs/cancel',
          payload: { id: 'x' }
        })
      ).statusCode
    ).toBe(401);
  });

  it('rejects malformed and unknown-field bodies as conversion_request_invalid', async () => {
    const { app } = makeHarness();
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { ...createBody, tenantId: 'tenant-9' }
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().code).toBe('conversion_request_invalid');
    const malformed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL, 'content-type': 'application/json' },
      payload: '{not json'
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().code).toBe('conversion_request_invalid');
    const oversized = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { ...createBody, prompt: '字'.repeat(1024 * 1024) }
    });
    expect(oversized.statusCode).toBe(400);
    expect(oversized.json().code).toBe('conversion_request_invalid');
  });
});

describe('self scope: create / list / detail / cancel', () => {
  it('creates a job (201) with the legacy view shape', async () => {
    const { app } = makeHarness();
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    expect(response.statusCode).toBe(201);
    const job = response.json();
    expect(job).toMatchObject({
      id: 'job-fixed-id',
      targetKind: 'agent',
      status: 'waiting_product',
      prompt: createBody.prompt,
      events: [],
      runId: 'run-1',
      collaborationId: 'col-1',
      agentId: 'agent-constructor',
      grantId: 'grant-1',
      route: 'platform_native',
      reasonCode: 'simple_structured_prompt',
      policyRevisionId: 'conversion-route.tlaic.io/v1',
      policyDigest: 'sha256:conversion-route-v1',
      agentSlotBindingRef: 'grant-1|agent-constructor||platform_native',
      authoringPluginKey: 'agent_authoring',
      createdAt: FIXED_NOW.toISOString(),
      updatedAt: FIXED_NOW.toISOString()
    });
    // Empty optional fields are omitted, never null.
    expect(job).not.toHaveProperty('productId');
    expect(job).not.toHaveProperty('lastError');
    expect(job).not.toHaveProperty('externalExecution');
    expect(job).not.toHaveProperty('writeReceipt');
    expect(job).not.toHaveProperty('sandboxId');
  });

  it('lists jobs as {data:[...]} and keeps owners apart', async () => {
    const { app } = makeHarness();
    await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    const list = await app.inject({
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
    const other = await app.inject({
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': 'tenant-1|user-2' }
    });
    expect(other.json().data).toEqual([]);
    const otherTenant = await app.inject({
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': 'tenant-2|user-9' }
    });
    expect(otherTenant.json().data).toEqual([]);
  });

  it('gets detail by id and answers 404 for missing or foreign jobs', async () => {
    const { app } = makeHarness();
    await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    const detail = await app.inject({
      url: '/api/self/v1/conversion-jobs/detail?id=job-fixed-id',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().id).toBe('job-fixed-id');
    const foreign = await app.inject({
      url: '/api/self/v1/conversion-jobs/detail?id=job-fixed-id',
      headers: { 'x-test-principal': 'tenant-1|user-2' }
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().code).toBe('conversion_job_not_found');
    const missing = await app.inject({
      url: '/api/self/v1/conversion-jobs/detail?id=nope',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(missing.statusCode).toBe(404);
  });

  it('cancels by body id or query id and converges honestly', async () => {
    const { app } = makeHarness({
      receipts: {
        observe: async () => {
          throw new ConversionError('unavailable', 'conversion_execution_failed', 'unused');
        }
      }
    });
    await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    const cancelled = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs/cancel',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { id: 'job-fixed-id' }
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('cancelling');

    const queryHarness = makeHarness({ newId: () => 'job-query-id' });
    await queryHarness.app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    const byQuery = await queryHarness.app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs/cancel?id=job-query-id',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: {}
    });
    expect(byQuery.statusCode).toBe(200);
    expect(byQuery.json().status).toBe('cancelling');
    const missingBody = await queryHarness.app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs/cancel?id=job-query-id',
      headers: { 'x-test-principal': PRINCIPAL, 'content-type': 'application/json' }
    });
    expect(missingBody.statusCode).toBe(400);
    expect(missingBody.json().code).toBe('conversion_request_invalid');
  });

  it('replays an idempotent create with 201 and the same job', async () => {
    const { app } = makeHarness();
    const body = { ...createBody, idempotencyKey: 'experience-skill:abc123' };
    const first = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: body
    });
    const replay = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: body
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json().id).toBe(first.json().id);
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/self/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { ...body, prompt: '另一个需求' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().code).toBe('conversion_idempotency_conflict');
  });
});

describe('experience preview', () => {
  it('returns the sealed snapshot view and rejects unavailable evidence', async () => {
    const snapshot = sealedFixture();
    const { app } = makeHarness({
      experience: { resolve: async () => snapshot }
    });
    const response = await app.inject({
      url: '/api/self/v1/conversion-jobs/experience?matterId=matter-9',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      version: 1,
      id: experienceFixture.expected.id,
      digest: experienceFixture.expected.digest,
      tenantId: 'tenant-1',
      ownerUserId: 'user-1',
      matterId: 'matter-9'
    });
    expect(body.goals).toHaveLength(2);
    expect(body.acceptance.occurredAt).toBe('2026-01-02T03:04:05.600Z');

    const unavailable = makeHarness({ experience: null });
    const missing = await unavailable.app.inject({
      url: '/api/self/v1/conversion-jobs/experience?matterId=matter-9',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(missing.statusCode).toBe(503);
    expect(missing.json().code).toBe('conversion_experience_unavailable');
  });
});

describe('runtime scope (agent.manage gate)', () => {
  it('answers 503 without a permission authority and 403 on deny', async () => {
    const unbound = makeHarness();
    const missing = await unbound.app.inject({
      url: '/api/runtime/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(missing.statusCode).toBe(503);
    expect(missing.json().code).toBe('conversion_runtime_unbound');

    const denied = makeHarness({}, { authorizeRuntime: async () => 'deny' });
    const forbidden = await denied.app.inject({
      url: '/api/runtime/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL }
    });
    expect(forbidden.statusCode).toBe(403);

    const anonymous = await denied.app.inject({ url: '/api/runtime/v1/conversion-jobs' });
    expect(anonymous.statusCode).toBe(401);
  });

  it('serves the four runtime routes when the gate allows', async () => {
    const { app } = makeHarness({}, { authorizeRuntime: async () => 'allow' });
    const created = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/conversion-jobs',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: createBody
    });
    expect(created.statusCode).toBe(201);
    expect(
      (
        await app.inject({
          url: '/api/runtime/v1/conversion-jobs',
          headers: { 'x-test-principal': PRINCIPAL }
        })
      ).json().data
    ).toHaveLength(1);
    expect(
      (
        await app.inject({
          url: '/api/runtime/v1/conversion-jobs/detail?id=job-fixed-id',
          headers: { 'x-test-principal': PRINCIPAL }
        })
      ).statusCode
    ).toBe(200);
    const cancelled = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/conversion-jobs/cancel',
      headers: { 'x-test-principal': PRINCIPAL },
      payload: { id: 'job-fixed-id' }
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('cancelling');
    // The runtime scope never mounts the experience preview.
    expect(
      (
        await app.inject({
          url: '/api/runtime/v1/conversion-jobs/experience?matterId=m',
          headers: { 'x-test-principal': PRINCIPAL }
        })
      ).statusCode
    ).toBe(404);
  });
});
