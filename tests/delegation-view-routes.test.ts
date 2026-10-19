import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { delegationReadViewSchema, delegationsResponseSchema } from '@keeco/contracts';
import type { DelegationReadViewDeps, DelegationUsageStore } from '@keeco/session';
import {
  registerDelegationViewRoutes,
  type DelegationViewOptions
} from '../apps/api/src/delegation-view.js';

/**
 * Delegation read-view routes (interfaces.md §9.2, A05 desktop request) —
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 *
 * The wire contract only: these cases pin the two GET faces against the
 * contracts DTOs with A05's strict-client discipline (safeParse or nothing
 * renders) over STRUCTURAL fakes of A04's read seam — the join semantics
 * themselves (outbox-null ⇒ initiator fields null) are A04's
 * `listDelegationReadViews` suites; what must not drift HERE is the route
 * envelope: query bounds (1..200, 400 outside — never a silent clamp), the
 * open/recent split, the {delegations: []} wrapper, and the budget face's
 * verbatim adjustment mapping. Bare Fastify: no loopback auth, no stores —
 * the route takes its principal by injection.
 */

const TENANT = 'tenant-view';

const record = (id: string, updatedAtMs: number) => ({
  id,
  sessionId: `session-${id}`,
  tenantId: TENANT,
  parentRunId: `run-${id}`,
  childRunId: null,
  kind: 'task' as const,
  taskPrompt: `task ${id}`,
  resultSchema: { type: 'object' as const },
  context: { taskPrompt: `task ${id}`, inputs: {} },
  recoveryCapability: null,
  depth: 1,
  resourceKeys: [],
  waitFor: [],
  state: 'dispatched' as const,
  result: null,
  resultDigest: null,
  resultValid: null,
  failure: null,
  createdByType: 'human' as const,
  createdById: 'user-1',
  authorityCeiling: null,
  createdAt: new Date(updatedAtMs - 5_000),
  updatedAt: new Date(updatedAtMs)
});

describe('data: delegation view routes (A05 wire contract)', () => {
  let app: FastifyInstance;
  let openCalls: number;
  let recentCalls: number;
  let lastLimit: number | null;

  const readDeps: DelegationReadViewDeps = {
    delegations: {
      listOpenDelegations: async (scope, limit) => {
        openCalls += 1;
        lastLimit = limit;
        expect(scope.tenantId).toBe(TENANT);
        // Epoch-ms, not seconds: createdAt is 5s earlier and the DTO rejects
        // negative timestamps, so this must stay well inside the epoch.
        return [record('d-open', 1_000_000)];
      },
      listRecentDelegations: async (scope, limit) => {
        recentCalls += 1;
        lastLimit = limit;
        expect(scope.tenantId).toBe(TENANT);
        return [record('d-recent', 2_000_000)];
      }
    },
    outbox: {
      getOrderByDelegation: async (_tenantId, sessionId, delegationId) =>
        delegationId === 'd-open'
          ? {
              orderKey: 'order-1',
              initiatorScope: 'initiator-scope',
              initiatorSeq: 1,
              orderDigest: 'digest',
              payload: {
                taskPrompt: 'task d-open',
                resultSchema: { type: 'object' as const },
                context: { taskPrompt: 'task d-open', inputs: {} },
                authorityCeiling: null,
                hardDeadline: 5_000_000,
                budgetReference: 'budget-1',
                materials: null,
                materialsDigest: null,
                sessionRef: 'session-d-open',
                delegationRef: 'd-open'
              },
              targetScope: 'target-label',
              sessionId,
              delegationId,
              cancelRequestedAt: null,
              renewalSeq: 0,
              createdAt: 500,
              updatedAt: 1_000
            }
          : null
    }
  };

  const usage: DelegationUsageStore = {
    initialize: async () => undefined,
    record: async () => ({ outcome: 'recorded' }),
    listByReference: async () => [],
    adjustmentFor: async (_tenantId, reference) => ({
      budgetReference: reference,
      settledCents: 100,
      actualCents: 60,
      deltaCents: -40,
      conservativeCount: 2,
      actualCount: 1
    })
  };

  const options = (): DelegationViewOptions => ({
    readDeps,
    usage,
    resolvePrincipal: () => ({ tenantId: TENANT })
  });

  beforeAll(() => {
    app = Fastify();
    registerDelegationViewRoutes(app, options());
    return app.ready();
  });

  afterAll(() => app.close());

  it('serves the open list by default with limit 50 and the DTO wrapper', async () => {
    openCalls = 0;
    recentCalls = 0;
    const response = await app.inject({ method: 'GET', url: '/api/v1/delegations' });
    expect(response.statusCode).toBe(200);
    expect(openCalls).toBe(1);
    expect(recentCalls).toBe(0);
    expect(lastLimit).toBe(50);
    const parsed = delegationsResponseSchema.safeParse(response.json());
    expect(parsed.success).toBe(true);
    const [row] = parsed.success ? parsed.data.delegations : [];
    const view = delegationReadViewSchema.safeParse(row);
    expect(view.success).toBe(true);
    if (view.success) {
      expect(view.data.orderKey).toBe('order-1');
      expect(view.data.targetScope).toBe('target-label');
      expect(view.data.hardDeadline).toBe(5_000_000);
      expect(view.data.budgetReference).toBe('budget-1');
      expect(view.data.cancelRequestedAt).toBeNull();
      expect(view.data.createdAt).toBe(995_000);
      expect(view.data.updatedAt).toBe(1_000_000);
    }
  });

  it('routes list=recent to the receipts seam and forwards an explicit limit', async () => {
    openCalls = 0;
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/delegations?list=recent&limit=200'
    });
    expect(response.statusCode).toBe(200);
    expect(openCalls).toBe(0);
    expect(recentCalls).toBe(1);
    expect(lastLimit).toBe(200);
    const body = response.json() as { delegations: unknown[] };
    expect(body.delegations).toHaveLength(1);
    // No outbox row ⇒ the initiator-side facts are null (absent, not guessed).
    const row = body.delegations[0] as Record<string, unknown>;
    expect(row['orderKey']).toBeNull();
    expect(row['targetScope']).toBeNull();
    expect(row['hardDeadline']).toBeNull();
    expect(row['budgetReference']).toBeNull();
  });

  it('rejects out-of-range limits with 400 — never a silent clamp', async () => {
    for (const limit of ['0', '201', '-1', 'abc']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/delegations?limit=${limit}`
      });
      expect(response.statusCode, `limit=${limit}`).toBe(400);
      expect((response.json() as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
    }
  });

  it('maps the budget adjustment verbatim (delta may be negative)', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/delegation-budget?reference=budget-1'
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      budgetReference: 'budget-1',
      settledCents: 100,
      actualCents: 60,
      deltaCents: -40,
      conservativeCount: 2,
      actualCount: 1
    });
  });

  it('requires a non-empty budget reference', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/delegation-budget' });
    expect(response.statusCode).toBe(400);
    expect((response.json() as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
  });
});
