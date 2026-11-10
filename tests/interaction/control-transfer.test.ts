import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  InMemoryInteractionStore,
  LeaseManager,
  ResourceManager
} from '@keeco/interaction-runtime';
import {
  ControlChannel,
  type ControlExecutor,
  type TransformLookup
} from '@keeco/interaction-view';
import type { ActionReceipt, SemanticAction } from '@keeco/interaction-contracts';
import { DeterministicProvider } from './helpers/deterministic.js';
import { makeSpec, testScope } from './helpers/fixtures.js';

/**
 * WP06 control transfer (§12.2/§9.2, A26/A27/A07) — the takeover → human
 * input → handback sequence and the fence CAS that kills a superseded
 * controller's late input AT THE BOUNDARY, not by disabling a UI button.
 * Input logging is privacy-bounded: time, kind, target — never text or keys.
 */

const RUN_A = { kind: 'run' as const, runId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8192' };
const ACCOUNT_A = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8293';
const ACCOUNT_B = '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8394';

function receipt(): ActionReceipt {
  return {
    operationId: newEntityId(),
    execution: 'completed',
    effect: 'confirmed',
    verification: 'passed',
    attachmentIds: []
  };
}

function pointerAction(transformRevision: number): SemanticAction {
  return {
    kind: 'pointer',
    target: { observationId: newEntityId(), targetRef: 'dom:btn-login', revision: 1 },
    frameRef: 'frame-1',
    transformRevision,
    x: 120,
    y: 40,
    action: 'click'
  };
}

function textAction(text: string): SemanticAction {
  return {
    kind: 'set_text',
    target: { observationId: newEntityId(), targetRef: 'dom:input-password', revision: 1 },
    text,
    mode: 'append'
  };
}

/** Records every admitted action; refusals can be scripted per test. */
class RecordingExecutor implements ControlExecutor {
  readonly admitted: SemanticAction[] = [];
  refuseNext: { code: string; message: string } | null = null;

  async execute(input: {
    action: SemanticAction;
  }): Promise<{ receipt: ActionReceipt } | { refused: { code: string; message: string } }> {
    if (this.refuseNext) {
      const refused = this.refuseNext;
      this.refuseNext = null;
      return { refused };
    }
    this.admitted.push(input.action);
    return { receipt: receipt() };
  }
}

function lookupOf(revision: number): TransformLookup {
  return { currentTransformRevision: () => revision };
}

async function setup() {
  const store = new InMemoryInteractionStore();
  const provider = new DeterministicProvider();
  const resources = new ResourceManager({ store, provider });
  const leases = new LeaseManager({ store });
  const provisioned = await resources.provision({
    scope: testScope(),
    ownerSubjectId: newEntityId(),
    spec: makeSpec(),
    exclusivityKey: null
  });
  if (provisioned.status !== 'ready') throw new Error('provision failed');
  return { store, leases, resource: provisioned.resource };
}

describe('WP06 control transfer and the fence CAS (A26/A27/A07)', () => {
  it('runs the full takeover sequence: agent → takeover → human input → handback (A07)', async () => {
    const { store, leases, resource } = await setup();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(7));

    // Agent holds the writable lease first.
    const agentLease = await leases.acquire({
      resourceId: resource.id,
      holder: RUN_A,
      ttlMs: 60_000
    });
    if ('refused' in agentLease) throw new Error(agentLease.refused);
    expect(agentLease.mode).toBe('agent');

    // Human takeover: agent lease revoked + fence bumped, human lease granted.
    const taken = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (taken.status !== 'granted') throw new Error(taken.reason);
    expect(taken.revokedLeaseId).toBe(agentLease.id);
    expect(taken.lease.mode).toBe('human');
    expect(taken.lease.holder).toEqual({ kind: 'controller', subjectId: ACCOUNT_A });
    expect(Number(taken.lease.fence)).toBeGreaterThan(Number(agentLease.fence));

    // Node-issued controller token, quoted at the CURRENT transform revision.
    const token = control.grantToken({
      leaseId: taken.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(taken.lease.fence)
    });
    const click = pointerAction(7);
    const executed = await control.submit({ token: token.token, action: click });
    if ('refused' in executed) throw new Error(executed.refused.code);
    expect(executor.admitted).toEqual([click]);

    // Handback: controller releases; the agent side re-acquires with a fresh
    // fence. The old controller token must be dead afterwards.
    const released = await leases.release({
      leaseId: taken.lease.id,
      expectedFence: taken.lease.fence
    });
    expect(released).toBe(true);
    const reLeased = await leases.acquire({
      resourceId: resource.id,
      holder: RUN_A,
      ttlMs: 60_000
    });
    if ('refused' in reLeased) throw new Error(reLeased.refused);
    const late = await control.submit({ token: token.token, action: pointerAction(7) });
    expect(late).toMatchObject({ refused: { at: 'control_boundary', code: 'lease_dead' } });
    expect(executor.admitted).toHaveLength(1);
  });

  it('refuses a second controller while a human holds control, then transfers via revoke (A26)', async () => {
    const { leases, resource } = await setup();
    const first = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (first.status !== 'granted') throw new Error(first.reason);
    // A second direct takeover is refused — one controller at a time.
    const second = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_B,
      ttlMs: 60_000
    });
    expect(second).toEqual({ status: 'refused', reason: 'already-human-controlled' });
    // Transfer path: revoke the first controller (fence bump), then grant B.
    const revoked = await leases.revoke({ leaseId: first.lease.id, reason: 'controller-transfer' });
    expect(revoked?.status).toBe('revoked');
    const transferred = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_B,
      ttlMs: 60_000
    });
    if (transferred.status !== 'granted') throw new Error(transferred.reason);
    expect(transferred.lease.holder).toEqual({ kind: 'controller', subjectId: ACCOUNT_B });
    expect(Number(transferred.lease.fence)).toBeGreaterThan(Number(first.lease.fence));
  });

  it("rejects a superseded controller's late input at the boundary, whatever the race (A26)", async () => {
    const { store, leases, resource } = await setup();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(7));
    const first = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (first.status !== 'granted') throw new Error(first.reason);

    // CAS on the LIVE lease: a token whose fence quote does not match the
    // lease's actual fence dies as fence_stale — this holds even if a future
    // path mutates a live lease's fence in place, and for mis-minted tokens.
    const misquoted = control.grantToken({
      leaseId: first.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(first.lease.fence) + 1
    });
    const cas = await control.submit({ token: misquoted.token, action: pointerAction(7) });
    expect(cas).toMatchObject({ refused: { at: 'control_boundary', code: 'fence_stale' } });
    expect(executor.admitted).toHaveLength(0);

    // Controller A's correctly-minted token. B's takeover revokes A's lease
    // and bumps the resource fence; A's client has no way to learn this
    // before its input lands — the boundary rejects it against lease truth.
    const staleToken = control.grantToken({
      leaseId: first.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(first.lease.fence)
    });
    await leases.revoke({ leaseId: first.lease.id, reason: 'controller-transfer' });
    const second = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_B,
      ttlMs: 60_000
    });
    if (second.status !== 'granted') throw new Error(second.reason);

    // NOTE: fenceMoved is NOT called here — rejection must hold even when the
    // channel never saw the notification (e.g. another API process granted B).
    const late = await control.submit({ token: staleToken.token, action: pointerAction(7) });
    expect(late).toMatchObject({ refused: { at: 'control_boundary', code: 'lease_dead' } });
    expect(executor.admitted).toHaveLength(0);

    // With the notification delivered, the same input is token_unknown —
    // also a boundary refusal, never a silent drop.
    control.fenceMoved(resource.id, Number(second.lease.fence));
    const lateAfterNotice = await control.submit({
      token: staleToken.token,
      action: pointerAction(7)
    });
    expect(lateAfterNotice).toMatchObject({
      refused: { at: 'control_boundary', code: 'token_unknown' }
    });

    // The new controller's input, quoted at the live fence, executes.
    const freshToken = control.grantToken({
      leaseId: second.lease.id,
      subjectId: ACCOUNT_B,
      resourceId: resource.id,
      fence: Number(second.lease.fence)
    });
    const ok = await control.submit({ token: freshToken.token, action: pointerAction(7) });
    if ('refused' in ok) throw new Error(ok.refused.code);
    expect(executor.admitted).toHaveLength(1);
  });

  it('refuses coordinate input quoted against a stale transform revision (A27)', async () => {
    const { store, leases, resource } = await setup();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(9));
    const taken = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (taken.status !== 'granted') throw new Error(taken.reason);
    const token = control.grantToken({
      leaseId: taken.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(taken.lease.fence)
    });
    // Client quotes revision 7; the live frame is revision 9 (rotation/DPI move).
    const stale = await control.submit({ token: token.token, action: pointerAction(7) });
    expect(stale).toMatchObject({ refused: { at: 'control_boundary', code: 'transform_stale' } });
    expect(executor.admitted).toHaveLength(0);
    const staleWheel = await control.submit({
      token: token.token,
      action: {
        kind: 'scroll',
        target: pointerAction(7).target,
        axis: 'y',
        delta: 100,
        at: { frameRef: 'frame-1', transformRevision: 7, x: 120, y: 40 }
      }
    });
    expect(staleWheel).toMatchObject({
      refused: { at: 'control_boundary', code: 'transform_stale' }
    });
    expect(executor.admitted).toHaveLength(0);
    const current = await control.submit({ token: token.token, action: pointerAction(9) });
    if ('refused' in current) throw new Error(current.refused.code);
    expect(executor.admitted).toHaveLength(1);
  });

  it('refuses exactly: expiry, resource mismatch, non-controller holder, agent mode, executor codes (A28)', async () => {
    const { store, leases, resource } = await setup();
    let clock = new Date();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(7), () => clock);

    // Controller lease in agent mode via the raw store: grantToken misuse the
    // CAS must catch as not_human_mode (holder matches, mode does not).
    const misLease = await store.acquireLease({
      leaseId: newEntityId(),
      resourceId: resource.id,
      holder: { kind: 'controller', subjectId: ACCOUNT_A },
      mode: 'agent',
      ttlMs: 60_000,
      now: new Date()
    });
    if (misLease.outcome === 'refused') throw new Error(misLease.reason);
    const misToken = control.grantToken({
      leaseId: misLease.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(misLease.lease.fence)
    });
    const wrongMode = await control.submit({ token: misToken.token, action: pointerAction(7) });
    expect(wrongMode).toMatchObject({
      refused: { at: 'control_boundary', code: 'not_human_mode' }
    });

    // Resource mismatch: token names another resource.
    const mismatchToken = control.grantToken({
      leaseId: misLease.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: newEntityId(),
      fence: Number(misLease.lease.fence)
    });
    const mismatch = await control.submit({ token: mismatchToken.token, action: pointerAction(7) });
    expect(mismatch).toMatchObject({
      refused: { at: 'control_boundary', code: 'resource_mismatch' }
    });

    // Agent-holder lease: a token minted against it is not a controller.
    // (mode misuse lease above still active → release it first)
    await store.releaseLease({
      leaseId: misLease.lease.id,
      expectedFence: misLease.lease.fence,
      now: new Date()
    });
    const agentLease = await leases.acquire({
      resourceId: resource.id,
      holder: RUN_A,
      ttlMs: 60_000
    });
    if ('refused' in agentLease) throw new Error(agentLease.refused);
    const agentToken = control.grantToken({
      leaseId: agentLease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(agentLease.fence)
    });
    const notController = await control.submit({
      token: agentToken.token,
      action: pointerAction(7)
    });
    expect(notController).toMatchObject({
      refused: { at: 'control_boundary', code: 'not_controller' }
    });

    // Deadline: the boundary clock, not the client, decides expiry.
    await leases.release({ leaseId: agentLease.id, expectedFence: agentLease.fence });
    const human = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (human.status !== 'granted') throw new Error(human.reason);
    const token = control.grantToken({
      leaseId: human.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(human.lease.fence)
    });
    clock = new Date(Date.now() + 120_000);
    const expired = await control.submit({ token: token.token, action: pointerAction(7) });
    expect(expired).toMatchObject({ refused: { at: 'control_boundary', code: 'lease_expired' } });
    clock = new Date();

    // Executor refusal passes through unchanged, marked as the executor's.
    const okToken = await control.submit({ token: token.token, action: pointerAction(7) });
    if ('refused' in okToken) throw new Error(okToken.refused.code);
    executor.refuseNext = { code: 'target_gone', message: 'target no longer resolves' };
    const downstream = await control.submit({ token: token.token, action: pointerAction(7) });
    expect(downstream).toMatchObject({ refused: { at: 'executor', code: 'target_gone' } });
  });

  it('logs input without text or key payloads — typed passwords leave no trace (§12.2)', async () => {
    const { store, leases, resource } = await setup();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(7));
    const taken = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (taken.status !== 'granted') throw new Error(taken.reason);
    const token = control.grantToken({
      leaseId: taken.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(taken.lease.fence)
    });
    const secret = 'hunter2-hunter2';
    const typed = await control.submit({ token: token.token, action: textAction(secret) });
    if ('refused' in typed) throw new Error(typed.refused.code);
    const keys = await control.submit({
      token: token.token,
      action: { kind: 'key', target: textAction(secret).target, keys: ['Enter'] }
    });
    if ('refused' in keys) throw new Error(keys.refused.code);

    const log = control.inputLog();
    expect(log).toHaveLength(2);
    for (const entry of log) {
      expect(Object.keys(entry).sort()).toEqual(['actionKind', 'at', 'targetRef']);
    }
    // The secret and the key sequence appear nowhere in the serialized log.
    expect(JSON.stringify(log)).not.toContain(secret);
    expect(JSON.stringify(log)).not.toContain('Enter');
  });

  it('bounds the input log (privacy log cannot grow unbounded)', async () => {
    const { store, leases, resource } = await setup();
    const executor = new RecordingExecutor();
    const control = new ControlChannel(store, executor, lookupOf(7));
    const taken = await leases.takeover({
      resourceId: resource.id,
      subjectId: ACCOUNT_A,
      ttlMs: 60_000
    });
    if (taken.status !== 'granted') throw new Error(taken.reason);
    const token = control.grantToken({
      leaseId: taken.lease.id,
      subjectId: ACCOUNT_A,
      resourceId: resource.id,
      fence: Number(taken.lease.fence)
    });
    for (let i = 0; i < 300; i += 1) {
      const done = await control.submit({ token: token.token, action: pointerAction(7) });
      if ('refused' in done) throw new Error(done.refused.code);
    }
    expect(control.inputLog().length).toBeLessThanOrEqual(256);
  });
});
