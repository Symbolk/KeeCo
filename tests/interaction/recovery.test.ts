import { describe, expect, it } from 'vitest';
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
 * WP03 step 7 — crash recovery and restart adoption (§9.3, A09):
 * journal evidence settles; missing evidence with an executing marker is
 * preserved as `unknown` and never re-dispatched; never-dispatched queued
 * work archives safely; an expired desktop lease leaves the surface
 * quiescent-pending until the old instance is confirmed quiescent (§9.2).
 */
describe('WP03 recovery', () => {
  const RUN = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' };
  const CONTEXT = {
    accountId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
    policyRevision: 'policy-1',
    grantRef: 'grant:run-1'
  };

  async function setup(exclusivityKey: string | null = null) {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const leases = new LeaseManager({ store });
    const controller = new OperationController({ store, provider });
    const recovery = new RecoveryService({
      store,
      journal: { queryReceipt: provider.queryReceipt }
    });
    const provisioned = await resources.provision({
      scope: testScope(),
      ownerAccountId: CONTEXT.accountId,
      spec: makeSpec(),
      exclusivityKey
    });
    if (provisioned.status !== 'ready') throw new Error('provision failed');
    const lease = await leases.acquire({
      resourceId: provisioned.resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in lease) throw new Error(lease.refused);
    return {
      store,
      provider,
      resources,
      leases,
      controller,
      recovery,
      resource: provisioned.resource,
      lease
    };
  }

  async function submitAndCrashAfterInput(
    controller: OperationController,
    provider: DeterministicProvider,
    resource: { id: string; nodeId: string },
    leaseId: string
  ): Promise<string> {
    const action = activateAction();
    const invocationId = '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab';
    const submitted = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId,
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId,
      action,
      deadlineMs: 60_000
    });
    if (submitted.outcome !== 'accepted') throw new Error(`submit: ${submitted.outcome}`);
    provider.nextAct = { behavior: 'crash-before-receipt' };
    await expect(
      controller.dispatchOne(resource.id, {
        workerId: 'worker-1',
        context: CONTEXT,
        action: { action }
      })
    ).rejects.toThrow('simulated crash');
    return submitted.operation.id;
  }

  it('settles from node-journal evidence after the crash window (A09)', async () => {
    const { controller, provider, recovery, resource, lease, store } = await setup();
    const operationId = await submitAndCrashAfterInput(controller, provider, resource, lease.id);
    // Simulate the restart: recovery scans with a clock past the deadline.
    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.settledFromJournal).toEqual([operationId]);
    const op = await store.getOperation(operationId);
    expect(op?.state).toBe('settled');
    expect(op?.stateReason).toBe('resolved-from-journal');
    expect(op?.receipt).not.toBeNull();
  });

  it('preserves unknown when the journal has no evidence — and never re-dispatches (A09)', async () => {
    const { controller, provider, recovery, resource, lease, store } = await setup();
    const action = activateAction();
    const submitted = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action,
      deadlineMs: 60_000
    });
    if (submitted.outcome !== 'accepted') throw new Error('submit failed');
    // Crash between input and receipt; THEN the journal loses the entry too
    // (the ACK and the durable journal are gone — the worst case §9.3 has).
    provider.nextAct = { behavior: 'crash-before-receipt' };
    await expect(
      controller.dispatchOne(resource.id, {
        workerId: 'worker-1',
        context: CONTEXT,
        action: { action }
      })
    ).rejects.toThrow('simulated crash');
    provider.journal.clear();

    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.unknownOperations.map((entry) => entry.operationId)).toEqual([
      submitted.operation.id
    ]);
    const op = await store.getOperation(submitted.operation.id);
    expect(op?.state).toBe('unknown');
    expect(op?.stateReason).toBe('receipt-lost-after-input');

    // A second scan does not resurrect it; the queue will not hand it out
    // again; a duplicate submit of the same invocation is still deduped.
    const again = await recovery.scan(new Date(Date.now() + 180_000));
    expect(again.unknownOperations).toEqual([]);
    const claim = await store.claimNextOperation(resource.id, {
      workerId: 'worker-2',
      now: new Date()
    });
    expect(claim).toBeNull();
    const resubmit = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action,
      deadlineMs: 60_000
    });
    expect(resubmit.outcome).toBe('duplicate');
    expect((await store.getOperation(submitted.operation.id))?.state).toBe('unknown');
  });

  it('archives accepted operations of an expired lease (never dispatched = no effect)', async () => {
    const { controller, recovery, resource, store, lease } = await setup();
    const action = activateAction();
    const submitted = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action,
      deadlineMs: 60_000
    });
    expect(submitted.outcome).toBe('accepted');
    if (submitted.outcome !== 'accepted') return;
    // The worker died before claiming anything; the lease expires.
    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.archivedOperations).toEqual([
      { operationId: submitted.operation.id, reason: 'lease-dead' }
    ]);
    expect((await store.getOperation(submitted.operation.id))?.state).toBe('archived');
    expect(report.expiredLeases).toEqual([lease.id]);
  });

  it('archives a dispatched-but-unmarked operation: the crash before any input (A09 safe window)', async () => {
    const { controller, recovery, resource, store, lease } = await setup();
    const action = activateAction();
    const submitted = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action,
      deadlineMs: 60_000
    });
    expect(submitted.outcome).toBe('accepted');
    if (submitted.outcome !== 'accepted') return;
    // Crash right after claim, before the executing marker: haltAfter claim.
    const halted = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action },
      haltAfter: 'claimed'
    });
    expect(halted.outcome).toBe('halted');
    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.archivedOperations).toEqual([
      { operationId: submitted.operation.id, reason: 'never-dispatched' }
    ]);
    expect((await store.getOperation(submitted.operation.id))?.state).toBe('archived');
  });

  it('expired desktop lease: surface is quiescent-pending, re-grant refused until confirmed (§9.2)', async () => {
    const nodeId = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192';
    const { leases, recovery, resources, resource, store } = await setup(desktopSurfaceKey(nodeId));
    const RUN_B = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-ab3d-5e6f7a81923a' };
    // Node lost (no renewal) — lease deadline passes.
    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.quiescentPendingSurfaces).toEqual([desktopSurfaceKey(nodeId)]);
    expect((await store.getResource(resource.id))?.quiescentPending).toBe(true);
    // A new run may NOT take the same physical desktop on faith.
    const refused = await leases.acquire({ resourceId: resource.id, holder: RUN_B, ttlMs: 60_000 });
    expect(refused).toEqual({ refused: 'quiescent-pending' });
    // Node/journal evidence that the old instance exited: surface frees.
    await resources.confirmQuiescent(resource.id);
    const granted = await leases.acquire({ resourceId: resource.id, holder: RUN_B, ttlMs: 60_000 });
    expect('refused' in granted).toBe(false);
  });

  it('isolated browser expiry does not gate a shared surface (no exclusivity key)', async () => {
    const { recovery, resource, store } = await setup(null);
    const report = await recovery.scan(new Date(Date.now() + 120_000));
    expect(report.quiescentPendingSurfaces).toEqual([]);
    expect((await store.getResource(resource.id))?.quiescentPending).toBe(false);
  });
});
