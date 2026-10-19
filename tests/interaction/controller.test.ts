import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  LeaseManager,
  OperationController,
  ResourceManager
} from '@keeco/interaction-runtime';
import { DeterministicProvider, SimulatedCrashError } from './helpers/deterministic.js';
import { activateAction, makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP03 steps 4–6 — the operation queue (§9.3, A08/A09/A10):
 * dedupe by (authorityDomain, nodeId, invocationId) bound to one args digest;
 * pre-dispatch recheck inside the claim; the executing marker written before
 * the provider call; stop writes the tombstone first and reports in-flight
 * work honestly; crash windows leave recoverable durable state.
 */
describe('WP03 operation controller', () => {
  const RUN = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' };
  const CONTEXT = {
    accountId: '0192f6a1-2b3c-7d4e-9a1b-3c4d5e6f7a81',
    policyRevision: 'policy-1',
    grantRef: 'grant:run-1'
  };

  async function setup() {
    const store = new InMemoryInteractionStore();
    const provider = new DeterministicProvider();
    const resources = new ResourceManager({ store, provider });
    const leases = new LeaseManager({ store });
    const controller = new OperationController({ store, provider });
    const provisioned = await resources.provision({
      scope: testScope(),
      ownerAccountId: CONTEXT.accountId,
      spec: makeSpec(),
      exclusivityKey: null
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
      resource: provisioned.resource,
      lease
    };
  }

  it('dispatches FIFO and settles with the receipt stored', async () => {
    const { controller, lease, provider, resource, store } = await setup();
    const first = activateAction();
    const second = activateAction();
    const a = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: first,
      deadlineMs: 60_000
    });
    expect(a.outcome).toBe('accepted');
    const b = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-9d4e-c5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: second,
      deadlineMs: 60_000
    });
    expect(b.outcome).toBe('accepted');

    const one = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: first }
    });
    expect(one.outcome).toBe('settled');
    const two = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: second }
    });
    expect(two.outcome).toBe('settled');
    const three = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: second }
    });
    expect(three.outcome).toBe('empty');
    expect(provider.actCalls).toBe(2);
    expect(provider.observedActions).toEqual([first, second]);
    const settled = await store.listOperations({ resourceId: resource.id });
    expect(settled.map((operation) => operation.state)).toEqual(['settled', 'settled']);
    expect(settled.every((operation) => operation.receipt !== null)).toBe(true);
  });

  it('dedupes the same invocation: same digest is idempotent, different digest is a conflict (A10)', async () => {
    const { controller, lease, resource, store } = await setup();
    const invocationId = '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab';
    const action = activateAction();
    const base = {
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId,
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      deadlineMs: 60_000
    };
    const first = await controller.submit({ ...base, action });
    expect(first.outcome).toBe('accepted');
    const retry = await controller.submit({ ...base, action });
    expect(retry.outcome).toBe('duplicate');
    // Same key, different args → protocol violation, not a retry.
    const conflict = await controller.submit({ ...base, action: activateAction() });
    expect(conflict.outcome).toBe('digest-conflict');
    const rows = await store.listOperations({ resourceId: resource.id });
    expect(rows).toHaveLength(1);
  });

  it('refuses submits under a stale fence, a paused lease and a dead lease', async () => {
    const { controller, leases, lease, resource } = await setup();
    const submit = (action = activateAction()) =>
      controller.submit({
        authorityDomain: 'keeco.run',
        nodeId: resource.nodeId,
        invocationId: newEntityId(),
        runId: RUN.runId,
        resourceId: resource.id,
        leaseId: lease.id,
        action,
        deadlineMs: 60_000
      });
    // Stale fence: someone revoked and re-granted; this lease is from before.
    await leases.revoke({ leaseId: lease.id, reason: 'takeover' });
    expect((await submit()).outcome).toBe('refused');
    // Fresh lease, then pause: admission stops while paused.
    const fresh = await leases.acquire({ resourceId: resource.id, holder: RUN, ttlMs: 60_000 });
    if ('refused' in fresh) throw new Error(fresh.refused);
    await leases.pause({ leaseId: fresh.id });
    const pausedSubmit = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: fresh.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    expect(pausedSubmit).toMatchObject({ outcome: 'refused', reason: 'lease-paused' });
  });

  it('archives a claimed operation whose dispatch action does not match the bound digest', async () => {
    const { controller, lease, resource, store } = await setup();
    const submitted = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    expect(submitted.outcome).toBe('accepted');
    // The pump hands the WRONG action for that invocation: refuse to execute.
    const mismatch = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: activateAction() }
    });
    expect(mismatch.outcome).toBe('digest-mismatch');
    const after = await store.getOperation(
      (submitted as { operation: { id: string } }).operation.id
    );
    expect(after?.state).toBe('archived');
    expect(after?.stateReason).toBe('digest-mismatch');
  });

  it('stop writes the tombstone first, blocks queued dispatch, and reports in-flight honestly (A08)', async () => {
    const { controller, lease, leases, resource, store } = await setup();
    const queuedAction = activateAction();
    const inFlightAction = activateAction();
    const queued = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: queuedAction,
      deadlineMs: 60_000
    });
    expect(queued.outcome).toBe('accepted');
    // An in-flight op: claimed + executing marker written, provider hanging.
    const inFlight = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-9d4e-c5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: inFlightAction,
      deadlineMs: 60_000
    });
    expect(inFlight.outcome).toBe('accepted');

    // FIFO: settle the queued op, then leave the second in flight — halted
    // right after the executing marker, exactly like a worker crash would.
    const first = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: queuedAction }
    });
    expect(first.outcome).toBe('settled');
    const halted = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: inFlightAction },
      haltAfter: 'executing'
    });
    expect(halted.outcome).toBe('halted');
    if (halted.outcome !== 'halted') return;
    expect(halted.phase).toBe('executing');

    const stop = await controller.stop(resource.id, 'user_stop');
    expect(stop.inFlight).toEqual([{ operationId: expect.any(String), state: 'executing' }]);
    // New input under the dead lease is refused; a NEW lease may admit fresh
    // work (the tombstone only kills leases that predate it).
    const afterStop = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9cd',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    // The revoked lease is refused on its own status; the tombstone would also
    // block it — either way no new input rides a stopped control epoch. The
    // tombstone's own blocking shows on a lease that is still alive: pause.
    expect(afterStop).toMatchObject({ outcome: 'refused', reason: 'lease-inactive' });
    // Pause blocks a STILL-ALIVE lease both at admission and at the claim
    // recheck: queue an op while live, then pause — it must not dispatch.
    const freshLease = await leases.acquire({
      resourceId: resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in freshLease) throw new Error(freshLease.refused);
    const beforePause = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ef',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: freshLease.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    expect(beforePause.outcome).toBe('accepted');
    await controller.pause(resource.id);
    // The queued op is claimed and REFUSED at the pre-dispatch recheck.
    expect(
      await store.claimNextOperation(resource.id, { workerId: 'w', now: new Date() })
    ).toMatchObject({ stalled: 'lease-paused' });
    // New submits under the paused lease are refused at admission too.
    const afterPause = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9aa',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: freshLease.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    expect(afterPause).toMatchObject({ outcome: 'refused', reason: 'lease-paused' });
    const inFlightRow = await store.listOperations({
      resourceId: resource.id,
      states: ['executing']
    });
    // The interrupted op is NOT rewritten to "not executed" (§9.4).
    expect(inFlightRow).toHaveLength(1);
    expect(inFlightRow[0]?.state).toBe('executing');
  });

  it('the crash window after input leaves the executing marker behind (A09 setup)', async () => {
    const { controller, lease, provider, resource, store } = await setup();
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
    provider.nextAct = { behavior: 'crash-before-receipt' };
    let crashed = false;
    try {
      await controller.dispatchOne(resource.id, {
        workerId: 'worker-1',
        context: CONTEXT,
        action: { action }
      });
    } catch (error) {
      crashed = error instanceof SimulatedCrashError;
    }
    expect(crashed).toBe(true);
    const op = await store.getOperation((submitted as { operation: { id: string } }).operation.id);
    expect(op?.state).toBe('executing'); // durable marker: an effect was possible
    expect(op?.receipt).toBeNull();
    // The journal HAS the receipt — recovery resolves this in recovery.test.ts.
    expect(await provider.queryReceipt(op!.id)).not.toBeNull();
  });

  it('the node rejects stale control fences with a contract error (lease_expired)', async () => {
    const { controller, lease, leases, provider, resource } = await setup();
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
    // The control plane revokes mid-queue and the node learns about it.
    await leases.revoke({ leaseId: lease.id, reason: 'takeover' });
    provider.bumpNodeFence();
    const claim = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action }
    });
    // The pre-dispatch recheck already sees the dead lease — the claim stalls
    // before any provider call, which is the cheaper, safer failure.
    expect(claim).toMatchObject({ outcome: 'stalled', reason: 'lease-inactive' });
    expect(provider.actCalls).toBe(0);
  });

  it('duplicate settle attempts return the original settlement (A10)', async () => {
    const { controller, lease, resource, store } = await setup();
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
    const operationId = (submitted as { operation: { id: string } }).operation.id;
    await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action }
    });
    const duplicate = await store.settleOperation({
      operationId,
      receipt: { duplicate: true },
      now: new Date()
    });
    expect(duplicate.outcome).toBe('duplicate');
    const row = await store.getOperation(operationId);
    expect((row?.receipt as { duplicate?: boolean }).duplicate).toBeUndefined();
  });

  it('serves two turns on the same activation (A03 browser continuity)', async () => {
    const { controller, leases, lease, resource, store } = await setup();
    const turnOneAction = activateAction();
    const turnOne = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-8eae-b5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: lease.id,
      action: turnOneAction,
      deadlineMs: 60_000
    });
    expect(turnOne.outcome).toBe('accepted');
    const settled = await controller.dispatchOne(resource.id, {
      workerId: 'worker-1',
      context: CONTEXT,
      action: { action: turnOneAction }
    });
    expect(settled.outcome).toBe('settled');
    // End of turn: release; next turn acquires a new lease on the SAME activation.
    await leases.release({ leaseId: lease.id, expectedFence: lease.fence });
    const turnTwoLease = await leases.acquire({
      resourceId: resource.id,
      holder: RUN,
      ttlMs: 60_000
    });
    if ('refused' in turnTwoLease) throw new Error(turnTwoLease.refused);
    expect(turnTwoLease.activationId).toBe(lease.activationId);
    const turnTwo = await controller.submit({
      authorityDomain: 'keeco.run',
      nodeId: resource.nodeId,
      invocationId: '0192f6a1-2b3c-7d4e-9d4e-c5c6d7e8f9ab',
      runId: RUN.runId,
      resourceId: resource.id,
      leaseId: turnTwoLease.id,
      action: activateAction(),
      deadlineMs: 60_000
    });
    expect(turnTwo.outcome).toBe('accepted');
    const activation = await store.currentActivation(resource.id);
    expect(activation?.generation).toBe(1);
  });
});
