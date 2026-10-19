import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  LeaseManager,
  OperationController,
  RecoveryService,
  ResourceManager
} from '@keeco/interaction-runtime';
import { DeterministicProvider } from './helpers/deterministic.js';
import { activateAction, desktopSurfaceKey, makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP12 step 5 — orphan resource reaping. A crash leaves ready/active rows
 * wedged with dead leases; the reaper closes them through the REAL lifecycle
 * path (tombstone → revoke → drain → provider.close) after a grace window.
 * Everything that must NOT be reaped — live leases, open operations,
 * quiescent-pending desktop surfaces, within-grace rows — is skipped with the
 * precise reason (A20 honesty: quarantine with leftovers, never a row flip).
 */
describe('WP12 orphan reap', () => {
  const RUN = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' };
  const CONTEXT = {
    accountId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
    policyRevision: 'policy-1',
    grantRef: 'grant:run-1'
  };
  const GRACE_MS = 5_000;

  async function setup(exclusivityKey: string | null = null) {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const leases = new LeaseManager({ store });
    const controller = new OperationController({ store, provider });
    const recovery = new RecoveryService({
      store,
      journal: { queryReceipt: async () => null },
      reaper: resources
    });
    const provisioned = await resources.provision({
      scope: testScope(),
      ownerAccountId: CONTEXT.accountId,
      spec: makeSpec(),
      exclusivityKey
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    return {
      store,
      provider,
      resources,
      leases,
      controller,
      recovery,
      resource: provisioned.resource
    };
  }

  it('reaps a crash-orphaned resource through the real close path after the grace', async () => {
    const { store, provider, leases, recovery, resource } = await setup();
    const lease = await leases.acquire({ resourceId: resource.id, holder: RUN, ttlMs: 60_000 });
    if ('refused' in lease) throw new Error(lease.refused);

    // Crash: no release, no close. Scan past the deadline expires the lease;
    // that expiry is the last control-plane fact, so the grace clock starts
    // there — reaping immediately after must refuse (within-grace).
    const afterScan = new Date(Date.now() + 120_000);
    const scan = await recovery.scan(afterScan);
    expect(scan.expiredLeases).toEqual([lease.id]);
    const tooEarly = await recovery.reapOrphanResources(afterScan, { graceMs: GRACE_MS });
    expect(tooEarly.reaped).toEqual([]);
    expect(tooEarly.skipped).toEqual([{ resourceId: resource.id, reason: 'within-grace' }]);

    const reap = await recovery.reapOrphanResources(
      new Date(afterScan.getTime() + GRACE_MS + 5_000),
      {
        graceMs: GRACE_MS
      }
    );
    expect(reap.reaped).toEqual([{ resourceId: resource.id, outcome: 'closed', leftovers: [] }]);
    expect((await store.getResource(resource.id))?.status).toBe('closed');
    expect(provider.closeCalls).toBe(1);
    const types = (await store.listResourceEvents(resource.id)).map((event) => event.type);
    expect(types).toContain('resource.reaped');
    expect(types).toContain('resource.closed');

    // A closed row is not a candidate anymore — the sweep is stable.
    const again = await recovery.reapOrphanResources(new Date(), { graceMs: 0 });
    expect(again.candidates).toBe(0);
  });

  it('never reaps a resource with a live lease or an open operation', async () => {
    const live = await setup();
    const liveLease = await live.leases.acquire({
      resourceId: live.resource.id,
      holder: RUN,
      ttlMs: 300_000
    });
    if ('refused' in liveLease) throw new Error(liveLease.refused);
    const report = await live.recovery.reapOrphanResources(new Date(), { graceMs: 0 });
    expect(report.skipped).toEqual([{ resourceId: live.resource.id, reason: 'lease-live' }]);
    expect((await live.store.getResource(live.resource.id))?.status).not.toBe('closed');

    // Dead lease but a queued operation still open: in-flight work, skip.
    const queued = await setup();
    const lease = await queued.leases.acquire({
      resourceId: queued.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in lease) throw new Error(lease.refused);
    const submitted = await queued.controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: queued.resource.nodeId,
      invocationId: newEntityId(),
      runId: RUN.runId,
      resourceId: queued.resource.id,
      leaseId: lease.id,
      action: activateAction(),
      deadlineMs: 300_000
    });
    if (submitted.outcome !== 'accepted') throw new Error('submit failed');
    await queued.leases.release({ leaseId: lease.id, expectedFence: lease.fence });
    const queuedReport = await queued.recovery.reapOrphanResources(new Date(), { graceMs: 0 });
    expect(queuedReport.skipped).toEqual([
      { resourceId: queued.resource.id, reason: 'operation-open' }
    ]);
    expect((await queued.store.getResource(queued.resource.id))?.status).not.toBe('closed');
  });

  it('never reaps a quiescent-pending desktop surface — a timer is not evidence (§9.2)', async () => {
    const nodeId = newEntityId();
    const { store, leases, recovery, resource } = await setup(desktopSurfaceKey(nodeId));
    const lease = await leases.acquire({ resourceId: resource.id, holder: RUN, ttlMs: 60_000 });
    if ('refused' in lease) throw new Error(lease.refused);
    const past = new Date(Date.now() + 120_000);
    const scan = await recovery.scan(past);
    expect(scan.quiescentPendingSurfaces.length).toBe(1);
    expect((await store.getResource(resource.id))?.quiescentPending).toBe(true);
    // Far past any grace: still skipped — only journal-proven confirmQuiescent
    // may re-open this surface, never the sweeper's clock.
    const far = new Date(past.getTime() + 86_400_000);
    const report = await recovery.reapOrphanResources(far, { graceMs: GRACE_MS });
    expect(report.skipped).toEqual([{ resourceId: resource.id, reason: 'quiescent-pending' }]);
    expect((await store.getResource(resource.id))?.status).not.toBe('closed');
  });

  it('without a closer every candidate is an honest no-closer skip', async () => {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const provisioned = await resources.provision({
      scope: testScope(),
      ownerAccountId: CONTEXT.accountId,
      spec: makeSpec(),
      exclusivityKey: null
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const recovery = new RecoveryService({ store, journal: { queryReceipt: async () => null } });
    const report = await recovery.reapOrphanResources(new Date(), { graceMs: 0 });
    expect(report.candidates).toBe(1);
    expect(report.skipped).toEqual([{ resourceId: provisioned.resource.id, reason: 'no-closer' }]);
    expect((await store.getResource(provisioned.resource.id))?.status).toBe('ready');
  });

  it('a provider that cannot clean up surfaces leftovers as quarantined, not closed (A20)', async () => {
    const { store, provider, leases, recovery, resource } = await setup();
    const lease = await leases.acquire({ resourceId: resource.id, holder: RUN, ttlMs: 60_000 });
    if ('refused' in lease) throw new Error(lease.refused);
    await recovery.scan(new Date(Date.now() + 120_000));
    provider.closeScript = { behavior: 'leftovers', refs: ['chromium:1234'] };
    const report = await recovery.reapOrphanResources(new Date(Date.now() + 240_000), {
      graceMs: GRACE_MS
    });
    expect(report.reaped).toEqual([
      {
        resourceId: resource.id,
        outcome: 'quarantined',
        leftovers: [{ kind: 'process', ref: 'chromium:1234' }]
      }
    ]);
    expect((await store.getResource(resource.id))?.status).toBe('quarantined');
  });

  it('the grace anchor honors the latest terminal lease fact (revoke-crash orphans)', async () => {
    const { store, provider, leases, recovery, resource } = await setup();
    const lease = await leases.acquire({ resourceId: resource.id, holder: RUN, ttlMs: 300_000 });
    if ('refused' in lease) throw new Error(lease.refused);
    // A takeover revoked the lease (terminal stamp now), then the process
    // crashed before close: the deadline lies in the future, but the anchor
    // is the revoke, so the resource becomes reap-eligible from there.
    await leases.revoke({ leaseId: lease.id, reason: 'human-takeover' });
    const revokedAt = Date.now();
    const before = await recovery.reapOrphanResources(new Date(revokedAt + GRACE_MS - 1_000), {
      graceMs: GRACE_MS
    });
    expect(before.skipped).toEqual([{ resourceId: resource.id, reason: 'within-grace' }]);
    const after = await recovery.reapOrphanResources(new Date(revokedAt + GRACE_MS + 5_000), {
      graceMs: GRACE_MS
    });
    expect(after.reaped.map((entry) => entry.outcome)).toEqual(['closed']);
    expect((await store.getResource(resource.id))?.status).toBe('closed');
    expect(provider.closeCalls).toBe(1);
  });
});
