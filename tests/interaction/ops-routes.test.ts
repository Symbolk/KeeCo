import { describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import { newEntityId } from '@keeco/ids';
import type { RuntimeEvent } from '@keeco/contracts';
import { InMemoryInteractionStore, ResourceManager } from '@keeco/interaction-runtime';
import type { InteractionScope } from '@keeco/interaction-runtime';
import type { RecoveryReport, ReapReport } from '@keeco/interaction-runtime';
import type { SessionPrincipal } from '../../apps/api/src/session-auth.js';
import {
  InteractionOpsHealth,
  registerInteractionOpsRoutes
} from '../../apps/api/src/interaction-ops.js';
import { DeterministicProvider } from './helpers/deterministic.js';
import { makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP12 step 5 运维面 — HTTP reachability and boundary conversions of
 * GET /api/v1/interactions/ops/status on a bare Fastify with the exact
 * per-request composition app.ts builds: the store aggregates are real
 * (in-memory implementation of the same port), the sweep facts come from the
 * real InteractionOpsHealth retention the sweep writes into, and the
 * directory decision is the composition-injected `sandbox.read` judgment.
 *
 * Boundary conversions under test: principal → accountId + user → tenant
 * scoping (another tenant's rows are invisible), the two-gate refusal
 * envelopes, the capacity truth's counted-statuses vocabulary, and the
 * events projection (component filter, newest first, bounded).
 */

const TENANT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8391';
const USER = '0192f6a1-71bd-7e4f-9c3a-1f2e3d4c5b6a';
const OTHER_TENANT = '0192f6a1-face-7e4f-9c3a-1f2e3d4c5b6b';
const ACCOUNT = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8392';
const NODE = newEntityId();

const event = (component: string, name: string, time: string): RuntimeEvent =>
  ({
    layer: 'L3',
    level: 'warn',
    component,
    name,
    message: `${name}:${time}`,
    id: newEntityId(),
    sequence: '1',
    time
  }) as RuntimeEvent;

interface OpsServer {
  server: FastifyInstance;
  store: InMemoryInteractionStore;
  health: InteractionOpsHealth;
  authorized: Array<{ id: string; tenantId: string }>;
}

async function makeServer(
  options: { principal?: object | null; allow?: boolean } = {}
): Promise<OpsServer> {
  const store = new InMemoryInteractionStore();
  const health = new InteractionOpsHealth({
    sweepEnabled: true,
    intervalMs: 60_000,
    orphanGraceMs: 600_000,
    providerComposed: true
  });
  const authorized: Array<{ id: string; tenantId: string }> = [];
  const server = Fastify({ logger: false });
  server.decorateRequest('sessionPrincipal', null);
  const principal = 'principal' in options ? options.principal : { accountId: ACCOUNT };
  if (principal !== null)
    server.addHook('onRequest', async (request) => {
      request.sessionPrincipal = {
        user: { id: USER, tenantId: TENANT },
        accountId: (principal as { accountId?: string }).accountId
      } as SessionPrincipal;
    });
  registerInteractionOpsRoutes(server, {
    store,
    health,
    node: { nodeId: NODE, maxLive: 8 },
    authorize: async (user) => {
      authorized.push(user);
      return options.allow !== false;
    },
    events: () => [
      event('browser-use', 'unrelated', '2026-10-16T01:00:00Z'),
      event('interaction', 'resource.reaped', '2026-10-16T02:00:00Z'),
      event('interaction', 'recovery.sweep_failed', '2026-10-16T03:00:00Z')
    ]
  });
  await server.ready();
  return { server, store, health, authorized };
}

const scopeOf = (tenantId: string): InteractionScope => ({
  ...testScope(),
  tenantId,
  workspaceId: newEntityId()
});

async function seed(store: InMemoryInteractionStore, tenantId: string) {
  const resources = new ResourceManager({ store, provider: new DeterministicProvider() });
  const result = await resources.provision({
    scope: scopeOf(tenantId),
    ownerSubjectId: ACCOUNT,
    spec: makeSpec({ nodeId: NODE }),
    exclusivityKey: null
  });
  if (result.status !== 'ready') throw new Error('seed provision failed');
  return result.resource;
}

const scanReport = (): RecoveryReport => ({
  expiredLeases: ['lease-1'],
  quiescentPendingSurfaces: [],
  archivedOperations: [{ operationId: 'op-1', reason: 'never-dispatched' }],
  unknownOperations: [],
  settledFromJournal: []
});

const reapReport = (): ReapReport => ({
  candidates: 2,
  reaped: [
    { resourceId: 'r-1', outcome: 'closed', leftovers: [] },
    { resourceId: 'r-2', outcome: 'quarantined', leftovers: [{ kind: 'process', ref: 'p-2' }] }
  ],
  skipped: [{ resourceId: 'r-3', reason: 'lease-live' }]
});

describe('interaction ops status route (WP12 step 5)', () => {
  it('403 account_resolution_required without an authoritative account', async () => {
    const { server } = await makeServer({ principal: { accountId: undefined } });
    const response = await server.inject({ method: 'GET', url: '/api/v1/interactions/ops/status' });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('account_resolution_required');
    await server.close();
  });

  it('403 permission_required when the directory denies sandbox.read, judged on the caller user', async () => {
    const { server, authorized } = await makeServer({ allow: false });
    const response = await server.inject({ method: 'GET', url: '/api/v1/interactions/ops/status' });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('permission_required');
    expect(authorized).toEqual([{ id: USER, tenantId: TENANT }]);
    await server.close();
  });

  it('200: tenant-scoped counts, 权限归属 list, capacity truth, sweep retention, filtered events', async () => {
    const ops = await makeServer();
    const mine = await seed(ops.store, TENANT);
    const foreign = await seed(ops.store, OTHER_TENANT);
    const sweptAt = new Date('2026-10-16T04:00:00Z');
    ops.health.recordScan(scanReport(), sweptAt);
    ops.health.recordReap(
      {
        ...reapReport(),
        skipped: [mine.id, foreign.id].map((resourceId) => ({
          resourceId,
          reason: 'lease-live' as const
        }))
      },
      sweptAt
    );
    ops.health.recordFailure('/private/foreign/workspace', sweptAt);

    const response = await ops.server.inject({
      method: 'GET',
      url: '/api/v1/interactions/ops/status'
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();

    // Exact aggregates for THIS tenant only (the other tenant's row is absent).
    const readyRow = body.resources.counts.find(
      (row: { status: string }) => row.status === 'ready'
    );
    expect(readyRow.count).toBe(1);

    // 权限归属: the live list names the owning account and workspace.
    expect(body.resources.live).toHaveLength(1);
    expect(body.resources.live[0]).toMatchObject({
      resourceId: mine.id,
      ownerAccountId: ACCOUNT,
      status: 'ready'
    });
    expect(body.resources.live[0].workspaceId).toBe(mine.scope.workspaceId);

    // Capacity: the same occupying-status vocabulary the open boundary uses.
    expect(body.capacity).toMatchObject({ nodeId: NODE, maxLive: 8 });
    expect(body.capacity.live).toBe(2); // this tenant's row + the other tenant's row on the node
    expect(body.capacity.countedStatuses).toContain('quarantined');

    // Sweep retention: report counts, quarantine surfaced, skipped reasons kept.
    expect(body.sweep).toMatchObject({
      sweepEnabled: true,
      intervalMs: 60_000,
      orphanGraceMs: 600_000,
      providerComposed: true,
      lastScanAt: sweptAt.toISOString(),
      lastReapAt: sweptAt.toISOString()
    });
    expect(body.sweep.lastScan).toMatchObject({ expiredLeases: 1, archivedOperations: 1 });
    expect(body.sweep.lastReap).toMatchObject({ candidates: 2, reaped: 2, quarantined: 1 });
    expect(body.sweep.lastReap.skipped).toEqual([{ resourceId: mine.id, reason: 'lease-live' }]);
    expect(response.body).not.toContain(foreign.id);
    expect(response.body).not.toContain('/private/foreign/workspace');
    expect(body.events[1].message).toBe('已回收残留资源。');

    // Events: interaction-component only, newest first.
    expect(body.events.map((entry: { name: string }) => entry.name)).toEqual([
      'recovery.sweep_failed',
      'resource.reaped'
    ]);
    await ops.server.close();
  });

  it('200 with honest zero-state before any sweep ran', async () => {
    const ops = await makeServer();
    const response = await ops.server.inject({
      method: 'GET',
      url: '/api/v1/interactions/ops/status'
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.sweep.lastScanAt).toBeNull();
    expect(body.sweep.lastScan).toBeNull();
    expect(body.sweep.lastReap).toBeNull();
    expect(body.resources.live).toEqual([]);
    expect(body.operations.counts).toEqual([]);
    await ops.server.close();
  });
});
