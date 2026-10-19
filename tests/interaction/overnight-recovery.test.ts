import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  LeaseManager,
  RecoveryService,
  ResourceManager
} from '@keeco/interaction-runtime';
import { DeterministicProvider } from './helpers/deterministic.js';
import { desktopSurfaceKey, makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP13 跨天恢复 (验收条款: "跨天恢复和过期委托测试,不靠把电脑一直开着
 * 来掩盖离线限制") — what a NEW day/process honestly finds after a task was
 * abandoned mid-flight, using a driven clock instead of a real overnight wait:
 *
 * - browser faces: the sweep reaps the orphan through the real close path; the
 *   session's recovery is a NEW open with the old association retained — never
 *   a pretend continuation of a dead resource;
 * - desktop faces (§9.2): the expired surface stays quiescent-pending and
 *   BLOCKS same-surface re-grants across rows (including brand-new resource
 *   rows) until journal-evidenced confirmQuiescent — a timer never revives a
 *   physical desktop.
 */
describe('WP13 overnight recovery (in-memory)', () => {
  const RUN = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8293' };
  const ACCOUNT = '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a82';
  const GRACE_MS = 5_000;

  async function setup() {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const leases = new LeaseManager({ store });
    const recovery = new RecoveryService({
      store,
      journal: { queryReceipt: async () => null },
      reaper: resources
    });
    return { store, provider, resources, leases, recovery };
  }

  it('browser face: the next day reaps the orphan and recovers by re-opening, history retained', async () => {
    const { store, resources, leases, recovery } = await setup();
    const sessionId = newEntityId();
    const first = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec(),
      exclusivityKey: null
    });
    if (first.status !== 'ready') throw new Error('provision failed');
    const lease = await leases.acquire({
      resourceId: first.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in lease) throw new Error(lease.refused);
    await store.associateSessionResource({
      sessionId,
      resourceId: first.resource.id,
      ownerAccountId: ACCOUNT,
      now: new Date()
    });

    // "Overnight": a driven clock 25h past the lease. The morning BOOT sweep
    // scans (expiry is the last control-plane fact — the grace clock starts
    // there); the sweep one grace later reaps through the real close path.
    const morning = new Date(Date.now() + 25 * 3_600_000);
    const scan = await recovery.scan(morning);
    expect(scan.expiredLeases).toEqual([lease.id]);
    const reap = await recovery.reapOrphanResources(
      new Date(morning.getTime() + GRACE_MS + 5_000),
      { graceMs: GRACE_MS }
    );
    expect(reap.reaped.map((entry) => entry.resourceId)).toEqual([first.resource.id]);
    expect((await store.getResource(first.resource.id))?.status).toBe('closed');

    // Recovery = a NEW open, never a continuation of the dead resource: the
    // old row refuses a lease outright, the session keeps BOTH links, and the
    // new resource serves immediately.
    const staleGrant = await leases.acquire({
      resourceId: first.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    expect(staleGrant).toEqual({ refused: 'resource-unavailable' });
    const second = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec(),
      exclusivityKey: null
    });
    if (second.status !== 'ready') throw new Error('re-provision failed');
    const newLease = await leases.acquire({
      resourceId: second.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    expect('refused' in newLease).toBe(false);
    await store.associateSessionResource({
      sessionId,
      resourceId: second.resource.id,
      ownerAccountId: ACCOUNT,
      now: new Date()
    });
    const linked = await store.listSessionResources({ ownerAccountId: ACCOUNT, sessionId });
    expect(linked.map((row) => row.id).sort()).toEqual(
      [first.resource.id, second.resource.id].sort()
    );
  });

  it('desktop face: the expired surface blocks same-surface re-grants across rows until confirmQuiescent (§9.2)', async () => {
    const { store, leases, recovery, resources } = await setup();
    const nodeId = newEntityId();
    const first = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec({ nodeId, kind: 'computer' }),
      exclusivityKey: desktopSurfaceKey(nodeId)
    });
    if (first.status !== 'ready') throw new Error('provision failed');
    const lease = await leases.acquire({
      resourceId: first.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in lease) throw new Error(lease.refused);

    // Overnight: lease expiry flips the surface quiescent-pending; the reaper
    // skips it at ANY clock distance (a timer is not quiescent evidence).
    const morning = new Date(Date.now() + 25 * 3_600_000);
    await recovery.scan(morning);
    expect((await store.getResource(first.resource.id))?.quiescentPending).toBe(true);
    const far = new Date(morning.getTime() + 86_400_000);
    const reap = await recovery.reapOrphanResources(far, { graceMs: GRACE_MS });
    expect(reap.skipped).toEqual([{ resourceId: first.resource.id, reason: 'quiescent-pending' }]);

    // The blocked grant is CROSS-ROW: a brand-new resource row on the same
    // surface also refuses — the physical desktop is not re-issued to a new
    // run while the old instance was never confirmed quiet.
    const second = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec({ nodeId, kind: 'computer' }),
      exclusivityKey: desktopSurfaceKey(nodeId)
    });
    if (second.status !== 'ready') throw new Error('provision failed');
    const blocked = await leases.acquire({
      resourceId: second.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    expect(blocked).toEqual({ refused: 'surface-busy' });

    // Journal-evidenced confirmation is the ONLY release: the surface serves
    // again, and only THEN does the sweep close the old row (the new row now
    // holds a live lease, so the reaper sees in-flight work, not an orphan).
    const confirmed = await resources.confirmQuiescent(first.resource.id);
    expect(confirmed?.quiescentPending).toBe(false);
    const granted = await leases.acquire({
      resourceId: second.resource.id,
      holder: RUN,
      ttlMs: 300_000
    });
    expect('refused' in granted).toBe(false);
    const afterConfirm = await recovery.reapOrphanResources(far, { graceMs: GRACE_MS });
    expect(afterConfirm.reaped.map((entry) => entry.resourceId)).toEqual([first.resource.id]);
  });

  it('a CLOSED desktop row never blocks its surface — only live quiescent-pending rows do', async () => {
    const { store, leases, recovery, resources } = await setup();
    const nodeId = newEntityId();
    const first = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec({ nodeId, kind: 'computer' }),
      exclusivityKey: desktopSurfaceKey(nodeId)
    });
    if (first.status !== 'ready') throw new Error('provision failed');
    await leases.acquire({ resourceId: first.resource.id, holder: RUN, ttlMs: 60_000 });
    const morning = new Date(Date.now() + 25 * 3_600_000);
    await recovery.scan(morning);
    await resources.confirmQuiescent(first.resource.id);
    await recovery.reapOrphanResources(morning, { graceMs: 0 });
    expect((await store.getResource(first.resource.id))?.status).toBe('closed');

    // Old row closed ⇒ the surface is free for a fresh row's lease.
    const second = await resources.provision({
      scope: testScope(),
      ownerAccountId: ACCOUNT,
      spec: makeSpec({ nodeId, kind: 'computer' }),
      exclusivityKey: desktopSurfaceKey(nodeId)
    });
    if (second.status !== 'ready') throw new Error('provision failed');
    const granted = await leases.acquire({
      resourceId: second.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    expect('refused' in granted).toBe(false);
  });
});
