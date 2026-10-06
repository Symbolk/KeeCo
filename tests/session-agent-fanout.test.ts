/**
 * G1 multi-agent entry (2026-10-01 handoff line 93/268/410): a multi-agent
 * selection must reach real per-agent execution — never "refuse and keep the
 * draft" as the deliverable. Three layers, in-memory twins + the REAL port:
 *
 * - SessionService.submit: agents ride the payload digest and the preflight
 *   verbatim; steer with agents refuses like every execution-shape change.
 * - createAgentRunSessionExecutionPort.preflight: the agents array is
 *   validated entry-by-entry (typed refusal, draft stays usable); the
 *   delegation lane binds an agent ONLY from the actor's RECORDED selection
 *   (an agent-type actor can never pick one itself); a fresh agent binding
 *   suppresses existingBinding (the child seals its OWN publication, never
 *   the parent's); steer still cannot change the target run's agent.
 * - SessionDelegation.fanoutAgentSelections: one delegation child per agent
 *   under the input's mainline run, deterministic ids (`agent:{input}:{ag}`),
 *   narrowed ceilings (exactly one selection entry, per-agent options),
 *   idempotent convergence for the crash window, honest per-agent refusal
 *   facts (`delegation.agent_refused`), and a failing/absent inline hook
 *   never fails the accepted input.
 *
 * WRITTEN, NOT RUN — executed in the unified verification phase (US14).
 */
import { describe, expect, it } from 'vitest';
import {
  buildExecutionBinding,
  type AgentRunService,
  type RunRecord,
  type RunStore
} from '@keeco/agent-runtime';
import { createAgentRunSessionExecutionPort } from '@keeco/execution-plane';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  SessionDelegation,
  SessionService,
  createMemorySessionCore,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';

const TENANT = 'tenant-a';
const WORKSPACE = 'ws-1';
const scope = { tenantId: TENANT, workspaceId: WORKSPACE };
const actor: SessionActorRef = {
  type: 'human',
  id: 'u1',
  authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
};

// ---- Layer 1: service admission --------------------------------------------------------

/** Records every preflight call; fakes the ledger row like US03's twin. */
class RecordingPort implements SessionExecutionPort {
  readonly prefetched: {
    agentId?: string | undefined;
    agents?: readonly { agentId: string }[] | undefined;
    executionOptions?: unknown;
  }[] = [];

  async preflight(input: {
    agentId?: string;
    agents?: readonly { agentId: string }[];
    executionOptions?: unknown;
  }) {
    this.prefetched.push({
      agentId: input.agentId,
      agents: input.agents,
      executionOptions: input.executionOptions
    });
    return { ok: true as const };
  }

  async submitRun() {
    return { outcome: 'created' as const, runId: 'run-agent-fan-1' };
  }

  async cancelRun() {
    return true;
  }
}

function recordingHarness() {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const port = new RecordingPort();
  const service = new SessionService({ store, admission, execution: port });
  return { service, port };
}

async function draftToken(service: SessionService): Promise<string> {
  const credential = await service.createDraft(TENANT, actor);
  return credential.submissionToken;
}

describe('SessionService multi-agent admission (G1, in-memory twin)', () => {
  it('steer with agents refuses as an execution-shape change', async () => {
    const h = recordingHarness();
    const token = await draftToken(h.service);
    const refused = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: '补充',
      kind: 'steer',
      targetRunId: 'run-agent-fan-1',
      agents: [{ agentId: 'ag-writer' }]
    });
    expect(refused).toMatchObject({ ok: false, code: 'steer_execution_options_unsupported' });
  });

  it('advance carries the selection verbatim into the execution preflight', async () => {
    const h = recordingHarness();
    const token = await draftToken(h.service);
    const accepted = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: '两位分别处理',
      kind: 'advance',
      agents: [
        { agentId: 'ag-writer' },
        { agentId: 'ag-reviewer', executionOptions: { approvalMode: 'full_access' } }
      ]
    });
    expect(accepted.ok).toBe(true);
    expect(h.port.prefetched).toHaveLength(1);
    // Admission-time validation is id-only: per-agent options ride the child.
    expect(h.port.prefetched[0]?.agents).toEqual([
      { agentId: 'ag-writer' },
      { agentId: 'ag-reviewer' }
    ]);
    expect(h.port.prefetched[0]?.agentId).toBeUndefined();
  });

  it('agents join the payload digest — a divergent replay conflicts', async () => {
    const h = recordingHarness();
    const token = await draftToken(h.service);
    const first = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: 'same text',
      kind: 'advance',
      agents: [{ agentId: 'ag-writer' }]
    });
    expect(first.ok).toBe(true);
    const replay = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: 'same text',
      kind: 'advance',
      agents: [{ agentId: 'ag-writer' }]
    });
    expect(replay.ok).toBe(true);
    if (first.ok && replay.ok) expect(replay.inputId).toBe(first.inputId);
    const conflict = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: 'same text',
      kind: 'advance',
      agents: [{ agentId: 'ag-other' }]
    });
    expect(conflict).toMatchObject({ ok: false, code: 'submission_conflict' });
    const omitted = await h.service.submit(scope, actor, {
      submissionToken: token,
      text: 'same text',
      kind: 'advance'
    });
    expect(omitted).toMatchObject({ ok: false, code: 'submission_conflict' });
  });
});

// ---- Layer 2: the execution port's agent authority rules --------------------------------

interface PortCall {
  tools: unknown;
  agent: unknown;
  existingBinding: unknown;
}

/** Runs object recording the exact arguments the port seals a binding with. */
function recordingRuns() {
  const calls: PortCall[] = [];
  const runs = {
    prepareSessionExecution: async (
      input: { tools?: unknown },
      context: { agent?: unknown; existingBinding?: unknown }
    ) => {
      calls.push({
        tools: input.tools,
        agent: context.agent,
        existingBinding: context.existingBinding
      });
      const agent = context.agent as { agentId: string } | undefined;
      return {
        outcome: 'resolved' as const,
        model: { identifier: 'model-x' },
        binding: buildExecutionBinding({
          principal: {
            ...scope,
            subject: { kind: 'user', id: 'u1' },
            source: 'http-session',
            delegatedBy: null
          },
          agent: agent
            ? {
                agentId: agent.agentId,
                installationId: `inst-${agent.agentId}`,
                installationVersion: 1,
                releaseId: 'release-1',
                revisionId: 'revision-1',
                candidateId: 'candidate-1',
                decisionId: 'decision-1',
                revisionDigest: `sha256:${'a'.repeat(64)}`,
                candidateDigest: `sha256:${'b'.repeat(64)}`,
                behaviorDigest: `sha256:${'c'.repeat(64)}`,
                compilerVersion: 'test/v1'
              }
            : null,
          model: null,
          tools: [],
          skills: [],
          budget: { maxCalls: 4, maxAttemptsPerCall: 1, runDeadlineMs: 60000 },
          targetRequirements: {
            networkPolicy: null,
            deploymentTarget: null,
            sandboxProvider: null
          },
          compilerVersion: 'execution-binding-compiler/v1'
        })
      };
    }
  } as unknown as AgentRunService;
  return { runs, calls };
}

/** Ledger row stub: the port's own gates are the unit under test here — the
 *  real revalidate/membership semantics are pinned by the PG suites. */
function parentRunStub(fields: { parentRunId: string; sessionId: string; agentId: string | null }) {
  return {
    id: fields.parentRunId,
    tenantId: TENANT,
    status: 'running',
    binding: {
      principal: null,
      agent: fields.agentId
        ? { agentId: fields.agentId, installationId: `inst-${fields.agentId}` }
        : null,
      tools: [],
      skills: []
    },
    input: {
      prompt: 'parent',
      principal: { subject: { kind: 'user', id: 'u1' } },
      sessionContext: { sessionId: fields.sessionId, sourceInputSeq: 1 }
    }
  } as unknown as RunRecord;
}

function portHarness(options: {
  resolveAgent?: (
    tenantId: string,
    agentId: string
  ) => Promise<{ agentId: string; installationId: string }>;
  parent?: RunRecord;
}) {
  const { runs, calls } = recordingRuns();
  const runStore = {
    getRun: async (runId: string) =>
      options.parent && runId === options.parent.id ? options.parent : null,
    revalidateSessionRun: async () => ({ ok: true as const })
  } as Pick<RunStore, 'getRun' | 'revalidateSessionRun'>;
  const port = createAgentRunSessionExecutionPort({
    runs,
    runStore,
    workspaceId: WORKSPACE,
    nativeTools: ['native.baseline'],
    ...(options.resolveAgent ? { resolveAgent: options.resolveAgent } : {})
  });
  return { port, calls };
}

describe('session run port agent gates (G1)', () => {
  const resolver = {
    resolveAgent: async (_tenantId: string, agentId: string) => ({
      agentId,
      installationId: `inst-${agentId}`
    })
  };

  it('validates every agents entry — an unresolvable agent refuses with its typed code', async () => {
    const { port } = portHarness({
      resolveAgent: async (_tenantId, agentId) => {
        if (agentId === 'ag-dead')
          throw Object.assign(new Error('publication removed'), { code: 'agent_not_installed' });
        return { agentId, installationId: `inst-${agentId}` };
      }
    });
    const refused = await port.preflight({
      idempotencyKey: 'gate:agents:dead',
      prompt: 'p',
      actor,
      plugins: [],
      agents: [{ agentId: 'ag-ok' }, { agentId: 'ag-dead' }]
    });
    expect(refused).toMatchObject({ ok: false, reason: 'agent_not_installed' });
  });

  it('a non-human lane cannot submit a multi-agent selection', async () => {
    const { port } = portHarness(resolver);
    const lane: SessionActorRef = {
      type: 'service',
      id: 'channel:session-telegram',
      authorityCeiling: { tenantId: TENANT, workspaceId: WORKSPACE }
    };
    const refused = await port.preflight({
      idempotencyKey: 'gate:agents:lane',
      prompt: 'p',
      actor: lane,
      plugins: [],
      agents: [{ agentId: 'ag-writer' }]
    });
    expect(refused).toMatchObject({ ok: false, reason: 'agent_selection_unavailable' });
  });

  it('seals a FRESH binding for a recorded delegation-lane agent — never the parent’s', async () => {
    const parent = parentRunStub({
      parentRunId: 'run-parent-main',
      sessionId: 'sess-fan-1',
      agentId: null
    });
    const { port, calls } = portHarness({ ...resolver, parent });
    const childActor: SessionActorRef = {
      type: 'agent',
      id: 'u1',
      authorityCeiling: {
        tenantId: TENANT,
        workspaceId: WORKSPACE,
        agentSelection: [{ agentId: 'ag-writer' }]
      }
    };
    const ok = await port.preflight({
      idempotencyKey: 'gate:delegation:recorded',
      prompt: 'p',
      actor: childActor,
      plugins: [],
      sessionId: 'sess-fan-1',
      parentRunId: 'run-parent-main',
      agentId: 'ag-writer'
    });
    expect(ok).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    // The agent reference reached the resolver path and the parent's sealed
    // binding was NOT offered as existingBinding — the child is its own run.
    expect((calls[0]!.agent as { agentId: string }).agentId).toBe('ag-writer');
    expect(calls[0]!.existingBinding).toBeUndefined();
    // An agent publication owns its tools: no inherited/native tool list
    // rides the submission — an omitted `tools` means "the publication's
    // sealed surface decides" (authority.ts narrows, never widens).
    expect(calls[0]!.tools).toBeUndefined();
    expect(
      (ok as { executionBinding?: { agent?: { agentId: string } } }).executionBinding?.agent
        ?.agentId
    ).toBe('ag-writer');
  });

  it('an agent actor cannot bind an agent outside the recorded selection', async () => {
    const parent = parentRunStub({
      parentRunId: 'run-parent-main',
      sessionId: 'sess-fan-1',
      agentId: null
    });
    const { port } = portHarness({ ...resolver, parent });
    const childActor: SessionActorRef = {
      type: 'agent',
      id: 'u1',
      authorityCeiling: {
        tenantId: TENANT,
        workspaceId: WORKSPACE,
        agentSelection: [{ agentId: 'ag-writer' }]
      }
    };
    const refused = await port.preflight({
      idempotencyKey: 'gate:delegation:unrecorded',
      prompt: 'p',
      actor: childActor,
      plugins: [],
      sessionId: 'sess-fan-1',
      parentRunId: 'run-parent-main',
      agentId: 'ag-other'
    });
    expect(refused).toMatchObject({ ok: false, reason: 'agent_selection_unavailable' });
  });

  it('steer still cannot change the target run’s agent', async () => {
    const parent = parentRunStub({
      parentRunId: 'run-steer-target',
      sessionId: 'sess-fan-1',
      agentId: null
    });
    const { port } = portHarness({ ...resolver, parent });
    const refused = await port.preflight({
      idempotencyKey: 'gate:steer:change-agent',
      prompt: 'p',
      actor,
      plugins: [],
      targetRunId: 'run-steer-target',
      agentId: 'ag-writer'
    });
    expect(refused).toMatchObject({ ok: false, reason: 'steer_cannot_change_agent' });
  });
});

// ---- Layer 3: fan-out mechanics over the memory twin ------------------------------------

/** Scripted ledger with per-agent bindings and optional late removals. */
class FanoutLedger implements SessionExecutionPort {
  readonly preflights: {
    actorType: string;
    agentId?: string | undefined;
    agents?: readonly { agentId: string }[] | undefined;
    executionOptions?: unknown;
    parentRunId?: string | undefined;
  }[] = [];
  readonly submissions: {
    key: string;
    runRole?: string | undefined;
    parentRunId?: string | undefined;
  }[] = [];
  readonly refuseAgents = new Set<string>();
  private readonly statuses = new Map<string, string>();

  async preflight(input: {
    actor: SessionActorRef;
    agentId?: string;
    agents?: readonly { agentId: string }[];
    executionOptions?: unknown;
    parentRunId?: string;
  }) {
    this.preflights.push({
      actorType: input.actor.type,
      agentId: input.agentId,
      agents: input.agents,
      executionOptions: input.executionOptions,
      parentRunId: input.parentRunId
    });
    if (input.agentId && this.refuseAgents.has(input.agentId))
      return { ok: false as const, reason: 'agent_publication_removed' };
    for (const entry of input.agents ?? [])
      if (this.refuseAgents.has(entry.agentId))
        return { ok: false as const, reason: 'agent_publication_removed' };
    return {
      ok: true as const,
      executionBinding: input.agentId
        ? { agent: { agentId: input.agentId, installationId: `inst-${input.agentId}` } }
        : { agent: null }
    };
  }

  async submitRun(input: { idempotencyKey: string; runRole?: string; parentRunId?: string }) {
    this.submissions.push({
      key: input.idempotencyKey,
      runRole: input.runRole,
      parentRunId: input.parentRunId
    });
    const runId = `run-${input.idempotencyKey.replace(/[^a-z0-9]/gi, '')}`;
    if (this.statuses.has(runId)) return { outcome: 'duplicate' as const, runId };
    this.statuses.set(runId, 'running');
    return { outcome: 'created' as const, runId };
  }

  async cancelRun() {
    return true;
  }

  async runStatus(tenantId: string, runId: string) {
    if (tenantId !== TENANT) return null;
    return this.statuses.has(runId) ? { status: this.statuses.get(runId)! } : null;
  }
}

interface FanoutHarness {
  store: InMemorySessionStore;
  service: SessionService;
  delegations: SessionDelegation;
  ledger: FanoutLedger;
  /** Set when the inline hook is wired; records its invocations. */
  inlineCalls: { inputId: string; mainlineRunId: string }[];
}

function fanoutHarness(
  options: { inlineHook?: boolean; failingHook?: boolean } = {}
): FanoutHarness {
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const ledger = new FanoutLedger();
  const inlineCalls: { inputId: string; mainlineRunId: string }[] = [];
  const delegationsRef: { current: SessionDelegation | null } = { current: null };
  const service = new SessionService({
    store,
    admission,
    execution: ledger,
    // The production wiring shape (app.ts/worker.ts): late-bound because the
    // delegation service consumes this service.
    ...(options.inlineHook || options.failingHook
      ? {
          fanoutAgents: (
            tenantScope: { tenantId: string },
            sessionId: string,
            hint: { inputId: string; mainlineRunId: string }
          ) => {
            inlineCalls.push({ inputId: hint.inputId, mainlineRunId: hint.mainlineRunId });
            if (options.failingHook)
              return Promise.reject(new Error('crash between bind and fan-out'));
            return delegationsRef.current
              ? delegationsRef.current.fanoutAgentSelections(tenantScope, sessionId, hint)
              : Promise.resolve();
          }
        }
      : {})
  });
  const delegations = new SessionDelegation({
    store,
    delegations: store,
    sessions: service,
    execution: ledger,
    admission
  });
  delegationsRef.current = delegations;
  return { store, service, delegations, ledger, inlineCalls };
}

async function submitWithAgents(
  h: FanoutHarness,
  agents: { agentId: string; executionOptions?: { approvalMode: 'full_access' } }[]
): Promise<{ inputId: string; sessionId: string }> {
  const credential = await h.service.createDraft(TENANT, actor);
  const result = await h.service.submit(scope, actor, {
    submissionToken: credential.submissionToken,
    text: '两位分别处理这份材料',
    kind: 'advance',
    agents
  });
  if (!result.ok) throw new Error(`submit failed: ${result.code}`);
  return { inputId: result.inputId, sessionId: result.sessionId };
}

describe('SessionDelegation multi-agent fan-out (G1, in-memory twin)', () => {
  it('creates one dispatched child per agent with narrowed ceilings; the mainline stays generic', async () => {
    const h = fanoutHarness({ inlineHook: true });
    const { inputId, sessionId } = await submitWithAgents(h, [
      { agentId: 'ag-writer' },
      { agentId: 'ag-reviewer', executionOptions: { approvalMode: 'full_access' } }
    ]);
    expect(h.inlineCalls).toHaveLength(1);
    // The submit-time preflight is the generic mainline: no agentId.
    expect(h.ledger.preflights[0]?.agentId).toBeUndefined();

    const all = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    expect(all).toHaveLength(2);
    const writer = all.find((row) => row.id === `agent:${inputId}:ag-writer`);
    const reviewer = all.find((row) => row.id === `agent:${inputId}:ag-reviewer`);
    expect(writer).toBeTruthy();
    expect(reviewer).toBeTruthy();
    for (const row of [writer, reviewer]) {
      expect(row?.state).toBe('dispatched');
      expect(row?.childRunId).toBeTruthy();
      expect(row?.parentRunId).toBe(h.inlineCalls[0]?.mainlineRunId);
    }
    // Narrowing: each child's durable ceiling carries EXACTLY its own entry
    // (per-agent options included) — never the full selection.
    expect((writer?.authorityCeiling as { agentSelection: unknown[] }).agentSelection).toEqual([
      { agentId: 'ag-writer' }
    ]);
    expect((reviewer?.authorityCeiling as { agentSelection: unknown[] }).agentSelection).toEqual([
      { agentId: 'ag-reviewer', executionOptions: { approvalMode: 'full_access' } }
    ]);
    expect((reviewer?.authorityCeiling as { executionOptions?: unknown }).executionOptions).toEqual(
      { approvalMode: 'full_access' }
    );
    // Both children sealed their OWN agent bindings.
    expect(
      (writer?.authorityCeiling as { executionBinding?: { agent?: { agentId: string } } })
        .executionBinding?.agent?.agentId
    ).toBe('ag-writer');
    expect(
      (reviewer?.authorityCeiling as { executionBinding?: { agent?: { agentId: string } } })
        .executionBinding?.agent?.agentId
    ).toBe('ag-reviewer');
    // The mainline run keeps the session's main slot (children are trace work).
    const sessionRow = await h.store.getSession({ tenantId: TENANT }, sessionId);
    expect(sessionRow?.mainRunId).toBe(h.inlineCalls[0]?.mainlineRunId);
  });

  it('convergence is idempotent — a second pass creates and dispatches nothing new', async () => {
    const h = fanoutHarness({ inlineHook: true });
    const { inputId, sessionId } = await submitWithAgents(h, [{ agentId: 'ag-writer' }]);
    const before = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    const submissionsBefore = h.ledger.submissions.length;
    await h.delegations.fanoutAgentSelections({ tenantId: TENANT }, sessionId);
    const after = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    expect(after).toHaveLength(before.length);
    expect(h.ledger.submissions).toHaveLength(submissionsBefore);
    // The deterministic id is exactly the inline one — replay converges.
    expect(after.map((row) => row.id)).toContain(`agent:${inputId}:ag-writer`);
  });

  it('closes the crash window: no inline hook ⇒ the advance-style pass converges from durable facts', async () => {
    // No inline hook wired (the process died between run submit and fan-out).
    const h = fanoutHarness();
    const { inputId, sessionId } = await submitWithAgents(h, [
      { agentId: 'ag-writer' },
      { agentId: 'ag-reviewer' }
    ]);
    expect(await h.store.listDelegations({ tenantId: TENANT }, sessionId)).toHaveLength(0);
    await h.delegations.fanoutAgentSelections({ tenantId: TENANT }, sessionId);
    const converged = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    expect(converged.map((row) => row.id).sort()).toEqual(
      [`agent:${inputId}:ag-writer`, `agent:${inputId}:ag-reviewer`].sort()
    );
    for (const row of converged) {
      expect(row.state).toBe('dispatched');
      expect(row.childRunId).toBeTruthy();
    }
  });

  it('a failing inline hook never fails the accepted input — convergence heals it', async () => {
    const h = fanoutHarness({ failingHook: true });
    const { inputId, sessionId } = await submitWithAgents(h, [{ agentId: 'ag-writer' }]);
    expect(h.inlineCalls).toHaveLength(1); // it fired, and it threw.
    expect(await h.store.listDelegations({ tenantId: TENANT }, sessionId)).toHaveLength(0);
    await h.delegations.fanoutAgentSelections({ tenantId: TENANT }, sessionId);
    const healed = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    expect(healed.map((row) => row.id)).toEqual([`agent:${inputId}:ag-writer`]);
  });

  it('records an honest per-agent refusal fact; the sibling still runs', async () => {
    const h = fanoutHarness();
    const { inputId, sessionId } = await submitWithAgents(h, [
      { agentId: 'ag-writer' },
      { agentId: 'ag-dead' }
    ]);
    // The publication vanished AFTER acceptance (it resolved at submit time).
    h.ledger.refuseAgents.add('ag-dead');
    await h.delegations.fanoutAgentSelections({ tenantId: TENANT }, sessionId);
    const rows = await h.store.listDelegations({ tenantId: TENANT }, sessionId);
    expect(rows.map((row) => row.id)).toEqual([`agent:${inputId}:ag-writer`]);
    const { events } = await h.store.listEvents({ tenantId: TENANT }, sessionId, {});
    const refusal = events.find((event) => event.type === 'delegation.agent_refused');
    // delegate() wraps a preflight refusal as code='permission_denied' with
    // the ledger's typed reason as the message — the fact is durable either way.
    expect(refusal?.payload).toMatchObject({
      inputId,
      agentId: 'ag-dead',
      code: 'permission_denied',
      message: 'agent_publication_removed'
    });
    const calls = h.ledger.preflights.length;
    await h.delegations.fanoutAgentSelections({ tenantId: TENANT }, sessionId);
    expect(h.ledger.preflights).toHaveLength(calls);
  });
});
