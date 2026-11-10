import { describe, expect, it } from 'vitest';
import {
  buildCloudExitPlan,
  CloudExitService,
  type CloudExitFactsPort,
  type ExitResourceInput,
  type HandoffRecord,
  type SyncPendingIntent
} from '@keeco/session';

/**
 * Cloud exit planning (source only; executed by A05 in the isolated gate).
 * Exit must be blocked by unsynced writes and unhanded-over cloud authority,
 * and must never export enterprise-governed material or fabricate a copy of an
 * external authority.
 */

const handoff = (overrides: Partial<HandoffRecord>): HandoffRecord => ({
  transferId: 'h1',
  tenantId: 't1',
  resourceKind: 'session',
  resourceId: 's1',
  source: { nodeId: 'cloud', epoch: 0 },
  target: { nodeId: 'device', epoch: 0 },
  epoch: 1,
  phase: 'source-sealed',
  revision: 1,
  createdAt: '2026-10-17T00:00:00.000Z',
  updatedAt: '2026-10-17T00:00:00.000Z',
  freezingSince: null,
  finalCursor: null,
  finalRevision: null,
  manifest: null,
  snapshotDigest: null,
  prepared: null,
  sealed: null,
  activation: null,
  aborted: null,
  supersededBy: null,
  ...overrides
});

const resource = (overrides: Partial<ExitResourceInput> = {}): ExitResourceInput => ({
  resourceKind: 'session',
  resourceId: 's1',
  authority: 'cloud',
  governance: 'none',
  ...overrides
});

const pending = (overrides: Partial<SyncPendingIntent> = {}): SyncPendingIntent => ({
  requestKey: 'r1',
  digest: 'sha256:aaa',
  resourceKind: 'session',
  resourceId: 's1',
  operation: 'upsert',
  payload: { title: 'offline edit' },
  createdAt: '2026-10-17T00:00:00.000Z',
  ...overrides
});

const plan = (input: {
  resources: ExitResourceInput[];
  pendingIntents?: SyncPendingIntent[];
  handoffs?: HandoffRecord[];
}) =>
  buildCloudExitPlan({
    tenantId: 't1',
    generatedAt: '2026-10-17T00:00:00.000Z',
    resources: input.resources,
    pendingIntents: input.pendingIntents ?? [],
    handoffs: input.handoffs ?? []
  });

describe('buildCloudExitPlan', () => {
  it('blocks a cloud-authoritative resource until its handoff is sealed', () => {
    const notStarted = plan({ resources: [resource()] });
    expect(notStarted.ready).toBe(false);
    expect(notStarted.blockers[0]).toMatchObject({ kind: 'handoff_not_started' });
    expect(notStarted.resources[0]).toMatchObject({ disposition: 'export', requiresHandoff: true });

    const inFlight = plan({
      resources: [resource()],
      handoffs: [handoff({ phase: 'target-prepared' })]
    });
    expect(inFlight.blockers[0]).toMatchObject({ kind: 'handoff_incomplete' });
    // Deletion is planned, never performed: it is listed even while blocked.
    expect(inFlight.deletion[0]).toMatchObject({ action: 'delete-after-handoff' });

    const sealed = plan({
      resources: [resource()],
      handoffs: [handoff({ phase: 'target-active' })]
    });
    expect(sealed.ready).toBe(true);
    expect(sealed.deletion).toEqual([
      { resourceKind: 'session', resourceId: 's1', action: 'delete-after-handoff' }
    ]);
  });

  it('keeps enterprise and external authorities out of the export', () => {
    const restricted = plan({
      resources: [resource({ governance: 'restricted' })]
    });
    expect(restricted.ready).toBe(true);
    expect(restricted.resources[0]).toMatchObject({
      disposition: 'not-exported',
      requiresHandoff: false
    });
    expect(restricted.deletion[0]).toMatchObject({
      action: 'retain-server-copy'
    });

    const external = plan({
      resources: [resource({ governance: 'external-authority' })]
    });
    expect(external.resources[0]!.disposition).toBe('reference-only');
    expect(external.totals.referenceOnly).toBe(1);
  });

  it('never drops an unsettled pending intent', () => {
    const blocked = plan({
      resources: [resource({ authority: 'local' })],
      pendingIntents: [pending()]
    });
    expect(blocked.ready).toBe(false);
    expect(blocked.unsynced).toEqual([{ requestKey: 'r1', resourceId: 's1', operation: 'upsert' }]);
    expect(blocked.blockers.some((blocker) => blocker.kind === 'unsynced_writes')).toBe(true);

    const settled = plan({
      resources: [resource({ authority: 'local' })],
      pendingIntents: [
        pending({
          settled: { status: 'applied', settledAt: '2026-10-17T00:01:00.000Z' }
        })
      ]
    });
    expect(settled.ready).toBe(true);
    expect(settled.unsynced).toHaveLength(0);
  });

  it('blocks on running work supplied by the execution authority', () => {
    const running = plan({
      resources: [resource({ authority: 'local', runningWork: 2 })]
    });
    expect(running.ready).toBe(false);
    expect(running.blockers[0]).toMatchObject({ kind: 'running_work' });
  });

  it('blocks instead of assuming zero when running work cannot be read', () => {
    const unreadable = plan({
      resources: [resource({ authority: 'local', runningWork: null })]
    });
    expect(unreadable.ready).toBe(false);
    expect(unreadable.blockers[0]).toMatchObject({ kind: 'running_work_unverified' });
  });

  it('is deterministic for the same facts', () => {
    const first = plan({ resources: [resource({ authority: 'local' })] });
    const second = plan({ resources: [resource({ authority: 'local' })] });
    expect(first.planId).toBe(second.planId);
    expect(first.totals).toEqual({ export: 1, referenceOnly: 0, notExported: 0, bytes: 0 });
  });
});

describe('CloudExitService', () => {
  const service = (
    facts: CloudExitFactsPort,
    options: { resources?: ExitResourceInput[]; intents?: SyncPendingIntent[] } = {}
  ) =>
    new CloudExitService({
      state: { listOpenIntents: async () => options.intents ?? [] },
      handoffs: {
        listByResource: async (tenantId, resourceKind, resourceId) =>
          tenantId === 't1' && resourceKind === 'session' && resourceId === 's1'
            ? [handoff({ phase: 'target-active' })]
            : []
      },
      facts,
      now: () => new Date('2026-10-17T00:00:00.000Z')
    });

  it('fills unread running work and gathers each resource handoff from its own store', async () => {
    const calls: string[] = [];
    const plan = await service({
      listResources: async (tenantId) => {
        calls.push(`resources:${tenantId}`);
        return [resource()];
      },
      runningWork: async (tenantId, resourceKind, resourceId) => {
        calls.push(`work:${tenantId}:${resourceKind}:${resourceId}`);
        return 0;
      }
    }).plan('t1');
    expect(calls).toEqual(['resources:t1', 'work:t1:session:s1']);
    expect(plan.ready).toBe(true);
    expect(plan.deletion).toEqual([
      { resourceKind: 'session', resourceId: 's1', action: 'delete-after-handoff' }
    ]);
  });

  it('blocks the exit when the ledger cannot report running work', async () => {
    const plan = await service({
      listResources: () => Promise.resolve([resource({ authority: 'local' })]),
      runningWork: () => Promise.resolve(null)
    }).plan('t1');
    expect(plan.ready).toBe(false);
    expect(plan.blockers.map((blocker) => blocker.kind)).toEqual(['running_work_unverified']);
  });

  it('does not ask the ledger for facts the resource already carries', async () => {
    const plan = await service({
      listResources: () => Promise.resolve([resource({ authority: 'local', runningWork: 3 })]),
      runningWork: () => Promise.reject(new Error('ledger must not be asked'))
    }).plan('t1');
    expect(plan.ready).toBe(false);
    expect(plan.blockers[0]).toMatchObject({ kind: 'running_work' });
  });

  it('keeps unsettled intents in the plan instead of dropping them', async () => {
    const plan = await service(
      {
        listResources: () => Promise.resolve([resource({ authority: 'local' })]),
        runningWork: () => Promise.resolve(0)
      },
      { intents: [pending()] }
    ).plan('t1');
    expect(plan.ready).toBe(false);
    expect(plan.unsynced).toEqual([{ requestKey: 'r1', resourceId: 's1', operation: 'upsert' }]);
  });
});
