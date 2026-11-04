/**
 * W5-N2 (gate 附则 #7-E): `SessionDelegation.delegate` remote routing.
 *
 * The gate chain (session → permission → no-widening → depth → child cap →
 * resources) runs EXACTLY as before; only a declared `targetScope` hands the
 * order to the remote port. What this suite pins:
 *
 * - no targetScope ⇒ the local child-run path is untouched (byte-identical);
 * - a declared target routes to the remote port with the gate-passed facts,
 *   its durable row carries `executionScope`, and NO local child run is
 *   created (the work never silently executes locally);
 * - an undeclared remote channel refuses instead of falling back to local;
 * - the scope vocabulary (`cloud:`/`device:`) and the sealed deadline are
 *   enforced BEFORE the port is called;
 * - the gate chain still wins: a depth refusal never reaches the port.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase.
 */
import { describe, expect, it } from 'vitest';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionDelegation,
  SessionService,
  createMemorySessionCore,
  type CreateDelegationInput,
  type DelegateOutcome,
  type RemoteDelegationOrderExtras,
  type SessionActorRef,
  type SessionDelegationLimits,
  type SessionExecutionPort,
  type SessionRemoteDelegationPort,
  type SessionTenantScope
} from '@keeco/session';

const TENANT = 'tenant-a';
const WORKSPACE = 'ws-1';
const scope = { tenantId: TENANT, workspaceId: WORKSPACE };
const actor: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
};
const RESULT_SCHEMA = { type: 'string' as const };

/** Scripted ledger: every created run is 'running'. */
class ScriptedLedger implements SessionExecutionPort {
  companionPolicy?: { accountId: string; revision: number };
  created: string[] = [];
  /** Cancellations are recorded so an abandon can prove it never asked to
   *  stop a local run (a pending remote row has none to stop). */
  canceled: string[] = [];

  async preflight() {
    return {
      ok: true as const,
      ...(this.companionPolicy ? { companionPolicy: this.companionPolicy } : {})
    };
  }
  async submitRun(input: { idempotencyKey: string; kind: string }) {
    if (input.kind === 'steer') {
      return { outcome: 'deferred' as const, reason: 'steer_run_input_adoption_pending' };
    }
    if (this.created.includes(input.idempotencyKey)) {
      return { outcome: 'duplicate' as const, runId: this.runOf(input.idempotencyKey) };
    }
    this.created.push(input.idempotencyKey);
    return { outcome: 'created' as const, runId: this.runOf(input.idempotencyKey) };
  }
  async cancelRun(_tenantId: string, runId: string) {
    this.canceled.push(runId);
    return true;
  }
  async runStatus() {
    return { status: 'running' };
  }
  private runOf(key: string): string {
    return `run-${key.replace(/[^a-z0-9]/gi, '')}`;
  }
}

/**
 * The remote port's real behaviour (create the durable row first, then talk
 * to the wire) is A04's initiator, covered by its own suite. Here the port
 * records the exact call and performs the SAME durable create, so the test
 * observes routing, pass-through and the absence of a local run.
 */
class RecordingRemote implements SessionRemoteDelegationPort {
  calls: Array<{
    input: CreateDelegationInput;
    targetScope: string;
    extras: RemoteDelegationOrderExtras;
  }> = [];

  constructor(private readonly store: InMemorySessionStore) {}

  async delegate(
    scope: SessionTenantScope,
    sessionId: string,
    input: CreateDelegationInput,
    targetScope: string,
    extras: RemoteDelegationOrderExtras
  ): Promise<DelegateOutcome> {
    this.calls.push({ input, targetScope, extras });
    await this.store.createDelegation(scope, sessionId, { ...input, executionScope: targetScope });
    return { status: 'pending_admission', orderKey: `delegation:${input.delegationId}` };
  }
}

interface Harness {
  service: SessionService;
  store: InMemorySessionStore;
  delegations: SessionDelegation;
  ledger: ScriptedLedger;
  remote: RecordingRemote | undefined;
}

function harness(options: { remote?: boolean; limits?: Partial<SessionDelegationLimits> } = {}) {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const ledger = new ScriptedLedger();
  const service = new SessionService({ store, admission, execution: ledger });
  const remote = options.remote ? new RecordingRemote(store) : undefined;
  const delegations = new SessionDelegation({
    store,
    delegations: store,
    sessions: service,
    execution: ledger,
    ...(remote ? { remote } : {}),
    ...(options.limits ? { limits: options.limits } : {})
  });
  return { store, service, delegations, ledger, remote };
}

async function startSession(h: Harness): Promise<{ sessionId: string; parentRunId: string }> {
  const credential = await h.service.createDraft(TENANT, actor);
  const result = await h.service.submit(scope, actor, {
    submissionToken: credential.submissionToken,
    text: 'start',
    kind: 'advance'
  });
  if (!result.ok) throw new Error(`submit failed: ${result.code}`);
  const session = await h.store.getSession({ tenantId: TENANT }, result.sessionId);
  return { sessionId: result.sessionId, parentRunId: session!.mainRunId! };
}

const delegate = (
  h: Harness,
  sessionId: string,
  parentRunId: string,
  extra: Partial<Parameters<SessionDelegation['delegate']>[3]> = {}
) =>
  h.delegations.delegate(scope, actor, sessionId, {
    delegationId: 'd-remote',
    parentRunId,
    taskPrompt: 'summarize the edge report',
    resultSchema: RESULT_SCHEMA,
    ...extra
  });

describe('W5-N2 session delegation remote routing', () => {
  it('retains the companion policy on local children and refuses remote dispatch before creating an order', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    h.ledger.companionPolicy = { accountId: 'account-fixture', revision: 4 };
    const remote = await delegate(h, sessionId, parentRunId, {
      targetScope: 'device:fixture',
      targetDeadlineMs: 1_800_000_000_000
    });
    expect(remote).toMatchObject({ outcome: 'refused', code: 'permission_denied' });
    expect(h.remote!.calls).toEqual([]);
    expect(await h.store.getDelegation(scope, sessionId, 'd-remote')).toBeNull();
    const local = await delegate(h, sessionId, parentRunId);
    expect(local.outcome).toBe('created');
    expect(
      (await h.store.getDelegation(scope, sessionId, 'd-remote'))?.authorityCeiling
    ).toMatchObject({
      companionPolicy: h.ledger.companionPolicy
    });
  });
  it('keeps the local child-run path untouched when no target is declared', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId);
    if (result.outcome !== 'created') throw new Error(`delegate refused: ${result.outcome}`);
    expect(result.childRunId).toBeTruthy();
    expect(result.delegation.executionScope ?? null).toBeNull();
    expect(h.remote!.calls).toEqual([]);
    expect(h.ledger.created).toContain('delegation:d-remote');
  });

  it('routes a declared target to the remote port with the gate-passed facts', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000,
      budgetReference: 'resv-remote-1',
      materials: { format: 'keeco.resource-memory.v1', materials: [] },
      contextInputs: { doc: 'a.txt' },
      resourceKeys: ['doc:a.txt', 'doc:a.txt']
    });
    if (result.outcome !== 'created') throw new Error(`delegate refused: ${result.outcome}`);
    // The child run lives on the peer: no local run was ever submitted.
    expect(result.childRunId).toBeNull();
    expect(result.delegation.executionScope).toBe('cloud:tenant-b');
    expect(h.ledger.created).not.toContain('delegation:d-remote');
    expect(h.remote!.calls).toHaveLength(1);
    const call = h.remote!.calls[0]!;
    expect(call.targetScope).toBe('cloud:tenant-b');
    expect(call.input).toMatchObject({
      delegationId: 'd-remote',
      parentRunId,
      kind: 'task',
      depth: 1,
      createdByType: 'human',
      createdById: 'u1',
      // Deduped, exactly as the local branch builds its resource claim.
      resourceKeys: ['doc:a.txt'],
      // The local preflight binding is this host's fact; the order carries
      // the caller-facing ceiling instead.
      authorityCeiling: actor.authorityCeiling
    });
    expect(call.input.context).toEqual({
      taskPrompt: 'summarize the edge report',
      inputs: { doc: 'a.txt' }
    });
    expect(call.extras).toEqual({
      hardDeadline: 1_800_000_000_000,
      budgetReference: 'resv-remote-1',
      materials: { format: 'keeco.resource-memory.v1', materials: [] }
    });
    // Same deterministic fact the local branch appends.
    const events = await h.store.listEvents({ tenantId: TENANT }, sessionId, {
      afterSeq: 0,
      limit: 100
    });
    expect(
      events.events.some(
        (event) =>
          event.type === 'delegation.created' &&
          (event.payload as { delegationId?: string }).delegationId === 'd-remote'
      )
    ).toBe(true);
  });

  it('refuses an undeclared remote channel instead of executing locally', async () => {
    const h = harness();
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'invalid_request' });
    expect(h.ledger.created).not.toContain('delegation:d-remote');
    expect(await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote')).toBeNull();
  });

  it('refuses a scope outside the frozen vocabulary before the port is called', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'edge:device-3',
      targetDeadlineMs: 1_800_000_000_000
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'invalid_request' });
    expect(h.remote!.calls).toEqual([]);
  });

  it('requires the sealed deadline: the initiator never invents one', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'device:dev-9'
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'invalid_request' });
    expect(h.remote!.calls).toEqual([]);
  });

  it('derives the R16/R24 reservation identity when the caller supplies none', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000
    });
    if (result.outcome !== 'created') throw new Error(`delegate refused: ${result.outcome}`);
    const call = h.remote!.calls[0]!;
    // Deterministic from durable facts (tenant + order key), never a
    // tool/model-supplied value and never a wall-clock id.
    expect(call.extras.budgetReference).toBe('delrs:tenant-a:delegation%3Ad-remote');
  });

  it('refuses a non-canonical deadline (R22) instead of letting the initiator throw', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000.5
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'invalid_request' });
    expect(h.remote!.calls).toEqual([]);
    expect(await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote')).toBeNull();
  });

  it('refuses an agent-bound delegation rather than dropping the selection remotely', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000,
      agent: { agentId: 'agent-7' }
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'invalid_request' });
    expect(h.remote!.calls).toEqual([]);
  });

  it('runs the whole gate chain first: a depth refusal never reaches the port', async () => {
    const h = harness({ remote: true, limits: { maxDepth: 0 } });
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'device:dev-9',
      targetDeadlineMs: 1_800_000_000_000
    });
    expect(result).toMatchObject({ outcome: 'refused', code: 'depth_exceeded' });
    expect(h.remote!.calls).toEqual([]);
    expect(h.ledger.created).not.toContain('delegation:d-remote');
  });

  // ---- PENDING-ABANDON assertion sources (A04 spec 2026-10-18, A01 ruling) ----
  // A REMOTE row that never got a target fact stays `pending` forever when the
  // credential is permanently refused: `cancel()` needs that same credential.
  // The explicit HUMAN terminal lets the row converge without pretending the
  // target did not run — `canceled` + `remote_outcome_unknown`.
  const remotePending = async (h: Harness) => {
    const { sessionId, parentRunId } = await startSession(h);
    const result = await delegate(h, sessionId, parentRunId, {
      targetScope: 'cloud:tenant-b',
      targetDeadlineMs: 1_800_000_000_000
    });
    if (result.outcome !== 'created') throw new Error(`delegate refused: ${result.outcome}`);
    return sessionId;
  };

  it('B1: abandons a remote pending delegation as an explicit unknown-outcome terminal', async () => {
    const h = harness({ remote: true });
    const sessionId = await remotePending(h);
    const before = await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote');
    expect(before).toMatchObject({ state: 'pending', executionScope: 'cloud:tenant-b' });

    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-remote')).toBe(true);

    const abandoned = await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote');
    expect(abandoned).toMatchObject({ state: 'canceled' });
    // The code is the new terminal fact; the wording states the residual risk.
    expect(abandoned?.failure).toEqual({
      code: 'remote_outcome_unknown',
      message: '本端已停止等待；目标可能已执行，其结果不会自动回收。'
    });
  });

  it('B3: abandons without inventing facts: zero network, zero cancelRun, zero local run', async () => {
    const h = harness({ remote: true });
    const sessionId = await remotePending(h);
    const remoteCallsBefore = h.remote!.calls.length;
    const runsBefore = [...h.ledger.created];

    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-remote')).toBe(true);

    expect(h.ledger.created).toEqual(runsBefore);
    // No child run exists to stop, and no R02 may be attempted with the
    // credential that is already permanently refused.
    expect(h.ledger.canceled).toEqual([]);
    expect(h.remote!.calls).toHaveLength(remoteCallsBefore);
  });

  it('B4: refuses the pending abandon without control.stop', async () => {
    const h = harness({ remote: true });
    const sessionId = await remotePending(h);
    // 'u1' is the owner; a stranger has no membership at all.
    const stranger: SessionActorRef = { type: 'human', id: 'stranger', authorityCeiling: null };
    expect(await h.delegations.abandonDelegation(scope, stranger, sessionId, 'd-remote')).toBe(
      false
    );
    const untouched = await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote');
    expect(untouched).toMatchObject({ state: 'pending' });
    expect(untouched?.failure ?? null).toBeNull();
  });

  it('B5: a LOCAL pending delegation is still not abandonable (byte-identical path)', async () => {
    const h = harness({ remote: true });
    const { sessionId, parentRunId } = await startSession(h);
    await h.store.createDelegation({ tenantId: TENANT }, sessionId, {
      delegationId: 'd-local',
      parentRunId,
      kind: 'task',
      taskPrompt: 'local work',
      resultSchema: RESULT_SCHEMA,
      context: { taskPrompt: 'local work', inputs: {} },
      recoveryCapability: null,
      depth: 1,
      resourceKeys: [],
      waitFor: [],
      createdByType: 'human',
      createdById: 'u1',
      authorityCeiling: null,
      now: new Date()
    });
    const local = await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-local');
    expect(local).toMatchObject({ state: 'pending' });
    // The local branch is identified by the ABSENT remote scope, not by state:
    // `executionScope` NULL keeps every local row on the old guard.
    expect(local?.executionScope ?? null).toBeNull();
    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-local')).toBe(false);
    expect(await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-local')).toMatchObject({
      state: 'pending'
    });
  });

  it('B6: the pending abandon is idempotent (second call is false)', async () => {
    const h = harness({ remote: true });
    const sessionId = await remotePending(h);
    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-remote')).toBe(true);
    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-remote')).toBe(false);
  });

  it('B7: a DISPATCHED remote row is not abandoned here (cancel keeps its own path)', async () => {
    const h = harness({ remote: true });
    const sessionId = await remotePending(h);
    await h.store.setDelegationState(
      { tenantId: TENANT },
      sessionId,
      'd-remote',
      'dispatched',
      new Date()
    );
    // A dispatched row may be running on the peer; abandoning would claim an
    // unknown outcome that the R02 cancellation path can still resolve.
    expect(await h.delegations.abandonDelegation(scope, actor, sessionId, 'd-remote')).toBe(false);
    expect(await h.store.getDelegation({ tenantId: TENANT }, sessionId, 'd-remote')).toMatchObject({
      state: 'dispatched'
    });
  });
});
