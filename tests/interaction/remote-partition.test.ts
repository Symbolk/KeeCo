import { describe, expect, it } from 'vitest';
import type { NodeMessage } from '@keeco/interaction-contracts';
import { reassignmentDecision, readyGate, reconcile } from '@keeco/interaction-node';
import { makeEnvelope, makeLink } from './helpers/remote-harness.js';

/**
 * WP10 acceptance A18 (steps 4–5): ACK loss, network partition, expired
 * fences and recovery order. Partitioned or stale-freshness links fail
 * closed; recovery reconciles unknown operations BEFORE ready; the control
 * plane may not reassign a desktop while the node journal has unresolved
 * operations.
 */

function receipts(inbox: readonly unknown[]): Extract<NodeMessage, { type: 'receipt' }>[] {
  return inbox.filter(
    (message): message is Extract<NodeMessage, { type: 'receipt' }> =>
      typeof message === 'object' &&
      message !== null &&
      'type' in message &&
      (message as { type: string }).type === 'receipt'
  );
}

describe('remote node partition and recovery (A18)', () => {
  it('ACK loss: the control-plane retry gets the stored receipt, never a second execution', async () => {
    const harness = makeLink();
    const envelope = makeEnvelope({ secret: harness.secret });
    harness.transport.dropNextNodeToCp(1); // first receipt vanishes
    await harness.send(envelope);
    expect(receipts(harness.transport.cpInbox)).toHaveLength(0);
    await harness.send(envelope); // control plane retries the same invocation
    expect(harness.executor.calls).toHaveLength(1);
    const got = receipts(harness.transport.cpInbox);
    expect(got).toHaveLength(1);
    expect(got[0]!.receipt.execution).toBe('completed');
  });

  it('a partitioned link fails closed for new commands', async () => {
    const harness = makeLink();
    harness.transport.partition(true);
    const envelope = makeEnvelope({ secret: harness.secret });
    await harness.send(envelope);
    expect(harness.executor.calls).toHaveLength(0);
    // And the same holds with the link detached (connection gone).
    harness.transport.partition(false);
    harness.link.detach();
    const result = await harness.link.handle({ type: 'envelope', envelope });
    expect(result).toEqual({ handled: false, refusal: { kind: 'freshness' } });
  });

  it('expired qualification freshness refuses commands even on a live connection', async () => {
    const harness = makeLink({ freshnessMs: 5_000, startAt: 1_000 });
    const fresh = makeEnvelope({ secret: harness.secret });
    await harness.send(fresh);
    expect(harness.executor.calls).toHaveLength(1);
    harness.nowMs.value = 6_001; // qualification expired, still connected
    const stale = makeEnvelope({ secret: harness.secret });
    const result = await harness.link.handle({ type: 'envelope', envelope: stale });
    expect(result).toEqual({ handled: false, refusal: { kind: 'freshness' } });
    expect(harness.executor.calls).toHaveLength(1);
  });

  it('a late envelope from an old fence is rejected (single-controller, A26 discipline)', async () => {
    const harness = makeLink();
    const base = makeEnvelope({ secret: harness.secret });
    const onResource = (fence: number) =>
      makeEnvelope({
        secret: harness.secret,
        overrides: { fence, binding: { ...base.binding, resourceId: base.binding.resourceId } }
      });
    await harness.send(onResource(5));
    expect(harness.executor.calls).toHaveLength(1);
    const result = await harness.link.handle({ type: 'envelope', envelope: onResource(3) });
    expect(result).toEqual({ handled: false, refusal: { kind: 'fence', detail: '3<5' } });
    expect(harness.executor.calls).toHaveLength(1);
  });

  it('a past-deadline envelope is refused fail-closed regardless of everything else', async () => {
    const harness = makeLink();
    const envelope = makeEnvelope({
      secret: harness.secret,
      overrides: { deadlineMs: harness.nowMs.value - 1 }
    });
    const result = await harness.link.handle({ type: 'envelope', envelope });
    expect(result).toEqual({ handled: false, refusal: { kind: 'deadline' } });
    expect(harness.executor.calls).toHaveLength(0);
  });

  it('recovery order: reconcile queries unsettled operations before ready; unknown effects stay gated', () => {
    const key = { authorityDomain: 'a', nodeId: 'n', invocationId: 'i' };
    const reconciling = reconcile({
      journal: { readable: true, settled: [], unsettled: [key] },
      controlPlaneSettled: new Set()
    });
    expect(reconciling.status).toBe('reconciling');
    expect(reconciling.mustQuery).toEqual([key]);
    expect(readyGate({ readable: true, reconciled: false, unknownEffects: 0 })).toEqual({
      ready: false,
      reason: 'reconcile_pending'
    });
    // Unknown-execution effects never open the gate, even after reconcile.
    expect(
      readyGate({
        readable: true,
        reconciled: true,
        unknownEffects: 1
      })
    ).toEqual({ ready: false, reason: 'unknown_effects' });
    expect(readyGate({ readable: true, reconciled: true, unknownEffects: 0 })).toEqual({
      ready: true
    });
    // An unreadable journal blocks outright — never "no history".
    expect(readyGate({ readable: false, reconciled: false, unknownEffects: 0 })).toEqual({
      ready: false,
      reason: 'journal_unreadable'
    });
  });

  it('the reassignment guard: lease expiry alone never frees a desktop with an unresolved journal', () => {
    expect(reassignmentDecision({ leaseExpired: true, unresolvedOperations: 1 })).toEqual({
      decision: 'quarantine',
      note: 'unresolved-journal'
    });
    expect(reassignmentDecision({ leaseExpired: true, unresolvedOperations: 0 })).toEqual({
      decision: 'allow',
      note: 'clean'
    });
    expect(reassignmentDecision({ leaseExpired: false, unresolvedOperations: 3 })).toEqual({
      decision: 'allow',
      note: 'no-lease'
    });
  });

  it('reconnect reconcile: attach reports the journal state, and staleness gates new commands', async () => {
    const harness = makeLink();
    await harness.send(makeEnvelope({ secret: harness.secret }));
    // A restart replays the same journal through a fresh attach report.
    harness.link.detach();
    harness.link.attach(harness.transport.nodeTransport, harness.nowMs.value);
    const report = [...harness.transport.cpInbox]
      .reverse()
      .find((message) => (message as { type: string }).type === 'journal-report') as
      Extract<NodeMessage, { type: 'journal-report' }> | undefined;
    expect(report).toBeDefined();
    expect(report!.settled).toHaveLength(1);
    expect(report!.unsettled).toHaveLength(0);
    // Freshness expired meanwhile: the restarted link admits nothing new
    // until the control plane pushes a qualification.
    harness.nowMs.value = 10_001;
    expect(harness.link.admitsNewCommands()).toBe(false);
    await harness.link.handle({
      type: 'qualification',
      nodeId: harness.claims.nodeId,
      expiresMs: 20_000
    });
    expect(harness.link.admitsNewCommands()).toBe(true);
  });
});
