import { createHash } from 'node:crypto';
import type {
  AgentRunService,
  ExecutionBinding,
  ExecutionPrincipal,
  RunRecord,
  RunStore
} from '@keeco/agent-runtime';
import type {
  BranchAgentBinding,
  CollaborationEventRow,
  CollaborationRecord,
  MessageRecord,
  OuterBranch,
  OuterBranchStatus,
  OuterCommand,
  OuterFailureCode,
  OuterRunPrincipal,
  OuterRunRecord,
  OuterStatus,
  ParticipantRecord
} from './domain.js';
import {
  MAIN_THREAD_ID,
  checkAddParticipant,
  commandAllowed,
  canTransitionOuter,
  innerIdempotencyKey,
  isRetryableFailure,
  isTerminalOuter,
  isWaitingStatus,
  joinBranchOutputs,
  mergeBranches,
  requestDigest,
  validMessageContent
} from './domain.js';
import type {
  CollaborationStore,
  CollabScope,
  EventsPage,
  OuterPatch,
  RenameCollaborationResult
} from './store.js';

export interface ServiceObservation {
  layer: 'L1';
  level: 'info' | 'warn' | 'error';
  component: 'collaboration';
  name: string;
  message: string;
  collaborationId?: string;
  runId?: string;
}

export interface CollaborationServiceOptions {
  store: CollaborationStore;
  /** Inner execution authority (agent runtime service). */
  runs: AgentRunService;
  /** Read access to the inner run ledger for reconciliation. */
  runLedger: RunStore;
  scope: CollabScope;
  now?: () => Date;
  makeId?: (prefix: string) => string;
  onObservation?: (observation: ServiceObservation) => void;
  /**
   * Resolves published Agent config (P12) into per-branch prompt/tools.
   * Missing bindings refuse the agent id; the default stand-in reuses the
   * outer prompt with no tools and is not a published catalog.
   */
  publishedAgents?: PublishedAgentResolver;
}

/** Per-branch binding from a published Agent revision. P05 does not invent this. */
export interface BranchBinding {
  agentId: string;
  prompt: string;
  tools: string[];
  /**
   * Installed-agent pin facts (E01): proven by the production resolver through
   * resolveInstalledConfig (installation → release → revision → candidate →
   * live decision) and persisted on the branch so retries/rebuilds inherit the
   * ORIGINAL revisions — a new publication can never drift an accepted branch.
   */
  pin?: BranchAgentBinding | null;
}

export interface PublishedAgentResolver {
  resolve(input: {
    agentId: string;
    collaborationId: string;
    scope: CollabScope;
    outerPrompt: string;
  }): Promise<BranchBinding | null>;
}

const defaultPublishedAgents: PublishedAgentResolver = {
  async resolve(input) {
    return { agentId: input.agentId, prompt: input.outerPrompt, tools: [] };
  }
};

export type SubmitRunOutcome =
  | { outcome: 'created'; run: OuterRunRecord }
  | { outcome: 'duplicate'; run: OuterRunRecord }
  | { outcome: 'conflict' }
  | { outcome: 'rejected-agents' };

export type CommandOutcome =
  { outcome: 'accepted'; run: OuterRunRecord } | { outcome: 'rejected'; reason: string };

/** Legacy ChannelRunOutcome projection (P19 batch 45): durable state + answer. */
export interface ChannelRunProjection {
  /** Outer run state; the channels plane compares strings (legacy contract). */
  state: OuterStatus;
  /** Projected answer text on succeeded/partial; empty otherwise. */
  answer: string;
  /** Bounded failure taxonomy value, never raw provider text. */
  failureCode: string;
}

/** Inner agent-runtime failure codes map 1:1 onto the retryable subset here. */
function mapInnerFailure(code: string): OuterFailureCode {
  switch (code) {
    case 'budget_exhausted':
    case 'unknown_side_effect':
    case 'model_unavailable':
      return code;
    default:
      return 'internal_error';
  }
}

/** Branch status observed from one inner authority run. */
function branchStatusOf(innerStatus: string): OuterBranchStatus {
  switch (innerStatus) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'canceled':
      return 'cancelled';
    case 'pending':
      return 'queued';
    default:
      return 'running';
  }
}

const INNER_ACTIVE = ['pending', 'running', 'canceling'];

/** Event names for observed branch transitions. */
const BRANCH_EVENT: Record<OuterBranchStatus, string> = {
  queued: 'run.branch_queued',
  running: 'run.branch_started',
  succeeded: 'run.branch_succeeded',
  failed: 'run.branch_failed',
  cancelled: 'run.branch_cancelled'
};

/**
 * Collaboration coordination above the agent-runtime ledger. The outer run is
 * the user-visible lifecycle from the collaboration baseline; the inner run
 * stays the execution authority. Every state change appends its event in the
 * same store transaction, so EventsAfter replay always matches the record.
 */
export class CollaborationService {
  private readonly store: CollaborationStore;
  private readonly runs: AgentRunService;
  private readonly runLedger: RunStore;
  private readonly scope: CollabScope;
  private readonly now: () => Date;
  private readonly makeId: (prefix: string) => string;
  private readonly observe: (observation: ServiceObservation) => void;
  private readonly publishedAgents: PublishedAgentResolver;

  constructor(options: CollaborationServiceOptions) {
    this.store = options.store;
    this.runs = options.runs;
    this.runLedger = options.runLedger;
    this.scope = options.scope;
    this.now = options.now ?? (() => new Date());
    this.makeId =
      options.makeId ??
      ((prefix) =>
        `${prefix}_${createHash('sha256').update(`${prefix}:${this.now().toISOString()}:${Math.random()}`).digest('hex').slice(0, 24)}`);
    this.observe = (observation) => options.onObservation?.(observation);
    this.publishedAgents = options.publishedAgents ?? defaultPublishedAgents;
  }

  async createCollaboration(input: {
    kind: CollaborationRecord['kind'];
    purpose: CollaborationRecord['purpose'];
    title: string;
    ownerId: string;
  }): Promise<CollaborationRecord> {
    const record = await this.store.createCollaboration({
      collaborationId: this.makeId('colb'),
      kind: input.kind,
      purpose: input.purpose,
      title: input.title,
      ownerId: input.ownerId,
      tenantId: this.scope.tenantId,
      workspaceId: this.scope.workspaceId,
      now: this.now()
    });
    this.observe({
      layer: 'L1',
      level: 'info',
      component: 'collaboration',
      name: 'collaboration.created',
      message: `Collaboration ${record.id} created (${record.kind}/${record.purpose})`,
      collaborationId: record.id
    });
    return record;
  }

  /**
   * P19 batch 43 (channel conversation starter bridge): legacy runtime
   * find-or-create by caller-supplied collaboration id. The channel session
   * id is the stable identity of the conversation workspace; the first
   * admission creates it, later turns reuse it. `created` is true only in
   * the transaction that creates the workspace — exactly the legacy
   * CollaborationCreated contract. An existing row under a DIFFERENT scope
   * fails closed (the channel session id embeds tenant+user in its hash, so
   * a mismatch means corruption, never reuse).
   */
  async ensureCollaboration(input: {
    collaborationId: string;
    kind: CollaborationRecord['kind'];
    purpose: CollaborationRecord['purpose'];
    title: string;
    ownerId: string;
  }): Promise<{ record: CollaborationRecord; created: boolean }> {
    const existing = await this.store.getCollaboration(input.collaborationId);
    if (existing) {
      if (
        existing.tenantId !== this.scope.tenantId ||
        existing.workspaceId !== this.scope.workspaceId
      )
        throw new Error(`collaboration scope conflict: ${input.collaborationId}`);
      return { record: existing, created: false };
    }
    const record = await this.store.createCollaboration({
      collaborationId: input.collaborationId,
      kind: input.kind,
      purpose: input.purpose,
      title: input.title,
      ownerId: input.ownerId,
      tenantId: this.scope.tenantId,
      workspaceId: this.scope.workspaceId,
      now: this.now()
    });
    this.observe({
      layer: 'L1',
      level: 'info',
      component: 'collaboration',
      name: 'collaboration.created',
      message: `Collaboration ${record.id} created (${record.kind}/${record.purpose})`,
      collaborationId: record.id
    });
    return { record, created: true };
  }

  /**
   * Legacy rename (P19 batch 24): CAS-gated title update feeding the old
   * frontend's { collaborationId, name, expectedVersion, expectedName? }
   * contract; the store enforces the version guard and appends the
   * `collaboration.renamed` event in the same transaction.
   */
  async renameCollaboration(input: {
    collaborationId: string;
    title: string;
    expectedVersion: number;
    expectedTitle?: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
  }): Promise<RenameCollaborationResult> {
    const result = await this.store.renameCollaboration({ ...input, now: this.now() });
    if (result.outcome === 'renamed')
      this.observe({
        layer: 'L1',
        level: 'info',
        component: 'collaboration',
        name: 'collaboration.renamed',
        message: `Collaboration ${result.record.id} renamed to "${result.record.title}" (version ${result.record.version})`,
        collaborationId: result.record.id
      });
    return result;
  }

  async addParticipant(input: {
    collaborationId: string;
    principalType: ParticipantRecord['principalType'];
    principalId: string;
    role: ParticipantRecord['role'];
    participantScope: ParticipantRecord['participantScope'];
    actorType: ParticipantRecord['principalType'];
    actorId: string;
    reason?: string;
  }): Promise<
    | { outcome: 'added'; participant: ParticipantRecord }
    | { outcome: 'duplicate'; participant: ParticipantRecord }
    | { outcome: 'rejected'; reason: string }
  > {
    const check = checkAddParticipant(input);
    if (!check.allowed) {
      this.observe({
        layer: 'L1',
        level: 'warn',
        component: 'collaboration',
        name: 'participant.refused',
        message: `Participant add refused: ${check.reason}`,
        collaborationId: input.collaborationId
      });
      return { outcome: 'rejected', reason: check.reason! };
    }
    const result = await this.store.addParticipant({
      ...input,
      participantId: this.makeId('prt'),
      now: this.now()
    });
    if (result.outcome === 'added')
      this.observe({
        layer: 'L1',
        level: 'info',
        component: 'collaboration',
        name: 'participant.added',
        message: `Participant ${input.principalId} added as ${input.role} (${result.participant.status})`,
        collaborationId: input.collaborationId
      });
    return result;
  }

  async removeParticipant(input: {
    collaborationId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<import('./domain.js').ParticipantRecord | null> {
    return this.store.removeParticipant(input);
  }

  async listParticipants(collaborationId: string): Promise<ParticipantRecord[]> {
    return this.store.listParticipants(collaborationId);
  }

  /** The principal's current membership row, excluding removed memberships. */
  async membership(
    collaborationId: string,
    principalType: ParticipantRecord['principalType'],
    principalId: string
  ): Promise<ParticipantRecord | null> {
    const all = await this.store.listParticipants(collaborationId);
    return (
      all.find(
        (p) =>
          p.principalType === principalType &&
          p.principalId === principalId &&
          p.status !== 'removed'
      ) ?? null
    );
  }

  async postMessage(input: {
    collaborationId: string;
    threadId?: string;
    type: MessageRecord['type'];
    authorType: MessageRecord['authorType'];
    authorId: string;
    replyTo?: string | null;
    content: string;
  }): Promise<
    { outcome: 'posted'; message: MessageRecord } | { outcome: 'rejected'; reason: string }
  > {
    if (!validMessageContent(input.content))
      return { outcome: 'rejected', reason: 'invalid-content' };
    const result = await this.store.postMessage({
      messageId: this.makeId('msg'),
      collaborationId: input.collaborationId,
      threadId: input.threadId ?? MAIN_THREAD_ID,
      type: input.type,
      authorType: input.authorType,
      authorId: input.authorId,
      replyTo: input.replyTo ?? null,
      content: input.content,
      now: this.now()
    });
    if (result.outcome === 'posted')
      this.observe({
        layer: 'L1',
        level: 'info',
        component: 'collaboration',
        name: 'message.posted',
        message: `Message posted to ${result.message.threadId} (seq ${result.message.seq})`,
        collaborationId: input.collaborationId
      });
    return result;
  }

  async withdrawMessage(collaborationId: string, messageId: string): Promise<MessageRecord | null> {
    return this.store.withdrawMessage(collaborationId, messageId, this.now());
  }

  async listMessages(
    collaborationId: string,
    options: { limit: number; afterSeq?: number }
  ): Promise<MessageRecord[]> {
    return this.store.listMessages(collaborationId, options);
  }

  async listEvents(collaborationId: string, afterSeq: number, limit: number): Promise<EventsPage> {
    return this.store.listEvents(collaborationId, afterSeq, limit);
  }

  /** Live tail of the per-collaboration event log; see the store port. */
  subscribeEvents(
    collaborationId: string,
    afterSeq: number,
    listener: (events: CollaborationEventRow[]) => void
  ): () => void {
    return this.store.subscribeEvents(collaborationId, afterSeq, listener);
  }

  async getCollaboration(collaborationId: string): Promise<CollaborationRecord | null> {
    return this.store.getCollaboration(collaborationId);
  }

  async listCollaborations(options: {
    limit: number;
    afterCreatedAt?: Date;
    afterId?: string;
  }): Promise<CollaborationRecord[]> {
    return this.store.listCollaborations(this.scope, options);
  }

  async getOuterRun(runId: string): Promise<OuterRunRecord | null> {
    return this.store.getOuterRun(runId);
  }

  async listOuterRuns(collaborationId: string | null, limit: number): Promise<OuterRunRecord[]> {
    const runs = await this.store.listOuterRuns({ limit });
    return collaborationId ? runs.filter((run) => run.collaborationId === collaborationId) : runs;
  }

  /**
   * Submit one user message execution: outer run received → planning → inner
   * agent run(s) queued → running. Idempotent by request key + semantic digest
   * (collaboration, tenant/workspace, prompt, Agent set). `agents` (2–8 unique
   * ids) fans the run out to parallel branches bound through publishedAgents.
   */
  async submitRun(input: {
    collaborationId: string;
    requestKey: string;
    prompt: string;
    agents?: string[] | undefined;
    /** Submitting principal (E01); persisted and inherited by every continuation. */
    principal?: OuterRunPrincipal | null;
  }): Promise<SubmitRunOutcome> {
    if (input.agents !== undefined) {
      if (input.agents.length < 2 || input.agents.length > 8) return { outcome: 'rejected-agents' };
      if (new Set(input.agents).size !== input.agents.length) return { outcome: 'rejected-agents' };
    }
    const digest = requestDigest({
      tenantId: this.scope.tenantId,
      workspaceId: this.scope.workspaceId,
      collaborationId: input.collaborationId,
      prompt: input.prompt,
      agents: input.agents ?? null,
      principal: input.principal
        ? {
            kind: input.principal.subjectKind,
            id: input.principal.subjectId,
            source: input.principal.source
          }
        : null
    });
    let branches: OuterBranch[] | null = null;
    if (input.agents && input.agents.length >= 2) {
      branches = [];
      for (const agentId of input.agents) {
        const binding = await this.publishedAgents.resolve({
          agentId,
          collaborationId: input.collaborationId,
          scope: this.scope,
          outerPrompt: input.prompt
        });
        if (!binding) return { outcome: 'rejected-agents' };
        branches.push({
          agentId: binding.agentId,
          innerRunId: null,
          status: 'queued',
          prompt: binding.prompt,
          tools: [...binding.tools],
          binding: binding.pin ?? null,
          output: null
        });
      }
    }
    const created = await this.store.createOuterRun({
      runId: this.makeId('crun'),
      collaborationId: input.collaborationId,
      scope: this.scope,
      requestKey: input.requestKey,
      requestDigest: digest,
      maxAttempts: 2,
      prompt: input.prompt,
      principal: input.principal ?? null,
      branches,
      now: this.now()
    });
    if (created.outcome !== 'created') return created;
    this.observe({
      layer: 'L1',
      level: 'info',
      component: 'collaboration',
      name: 'run.submitted',
      message: `Outer run ${created.run.id} received (${input.requestKey}${
        branches ? `, ${branches.length} branches` : ''
      })`,
      collaborationId: input.collaborationId,
      runId: created.run.id
    });
    const started = await this.startAttempt(created.run);
    return { outcome: 'created', run: started };
  }

  /** Drives one execution attempt: planning → inner submit(s) → queued → running. */
  private async startAttempt(run: OuterRunRecord): Promise<OuterRunRecord> {
    let current = run;
    // E01: harvest the sealed bindings of prior inner runs BEFORE the planning
    // CAS clears their ids — every continuation (retry, waiting_input, resume,
    // rewind, crash recovery) revalidates the ORIGINAL binding instead of
    // re-resolving current defaults, so a new publication or a moved release
    // pin can never drift an already-accepted request.
    const inherited = await this.inheritedBindings(current);
    const resetBranches =
      current.status === 'received' && current.branches
        ? current.branches.map((branch) => ({
            ...branch,
            innerRunId: null,
            status: 'queued' as const,
            output: null
          }))
        : undefined;
    current = await this.cas(current, {
      status: 'planning',
      ...(resetBranches ? { branches: resetBranches, innerRunId: null } : {}),
      event: { type: 'run.planning', payload: { runId: run.id, attempt: current.attemptCount + 1 } }
    });
    const attempt = current.attemptCount + 1;
    if (current.branches) return this.startBranchAttempt(current, attempt, inherited);

    const submitted = await this.runs.submit(
      {
        idempotencyKey: innerIdempotencyKey(current.collaborationId, current.requestKey, attempt),
        prompt: current.prompt,
        tools: []
      },
      {
        principal: this.executionPrincipal(current),
        existingBinding: inherited.single
      }
    );
    if (submitted.outcome === 'refused')
      return this.refusedOuter(current, submitted.reason, submitted.message);
    if (submitted.outcome === 'conflict') {
      return this.cas(current, {
        status: 'failed',
        failure: { code: 'payload_invalid', message: 'Inner submission digest conflict' },
        event: { type: 'run.failed', payload: { runId: run.id, code: 'payload_invalid' } }
      });
    }
    current = await this.cas(current, {
      status: 'queued',
      innerRunId: submitted.run.id,
      attemptCount: attempt,
      event: {
        type: 'run.queued',
        payload: { runId: run.id, innerRunId: submitted.run.id, attempt }
      }
    });
    current = await this.cas(current, {
      status: 'running',
      event: { type: 'run.started', payload: { runId: run.id, innerRunId: submitted.run.id } }
    });
    return current;
  }

  /**
   * Sealed bindings of the prior inner runs of this outer run (E01): the
   * single continuation binding plus one per agent branch, keyed by agentId.
   * Read from the inner ledger — never from a request or a process Map.
   */
  private async inheritedBindings(run: OuterRunRecord): Promise<{
    single: ExecutionBinding | null;
    byAgent: Map<string, ExecutionBinding>;
  }> {
    const byAgent = new Map<string, ExecutionBinding>();
    const ids = new Set<string>();
    if (run.innerRunId) ids.add(run.innerRunId);
    if (run.continuationRunId) ids.add(run.continuationRunId);
    for (const branch of run.branches ?? []) if (branch.innerRunId) ids.add(branch.innerRunId);
    for (const innerId of ids) {
      const binding = (await this.runLedger.getRun(innerId))?.binding ?? null;
      if (binding?.agent) byAgent.set(binding.agent.agentId, binding);
    }
    const primary = run.continuationRunId ?? run.innerRunId;
    const single = primary ? ((await this.runLedger.getRun(primary))?.binding ?? null) : null;
    return { single, byAgent };
  }

  /** Persisted outer principal → execution principal; unknown sources stay null (fail closed). */
  private executionPrincipal(run: OuterRunRecord): ExecutionPrincipal | null {
    const principal = run.principal;
    if (!principal) return null;
    if (
      principal.source !== 'http-session' &&
      principal.source !== 'ws-session' &&
      principal.source !== 'trusted-local' &&
      principal.source !== 'channel' &&
      principal.source !== 'acp-stdio'
    )
      return null;
    return {
      tenantId: run.tenantId,
      workspaceId: run.workspaceId,
      subject: { kind: principal.subjectKind, id: principal.subjectId },
      source: principal.source,
      delegatedBy: null
    };
  }

  /** Inner submission refused at admission: outer fails closed, nothing executes. */
  private refusedOuter(
    run: OuterRunRecord,
    reason: string,
    message: string
  ): Promise<OuterRunRecord> {
    const code: OuterFailureCode =
      reason === 'principal_missing' || reason === 'account_disabled'
        ? 'auth_invalid'
        : 'config_invalid';
    this.observe({
      layer: 'L1',
      level: 'warn',
      component: 'collaboration',
      name: 'run.submission_refused',
      message: `Inner submission refused: ${reason} (${message})`,
      runId: run.id,
      collaborationId: run.collaborationId
    });
    return this.cas(run, {
      status: 'failed',
      failure: { code, message: `Inner submission refused: ${reason}` },
      event: { type: 'run.failed', payload: { runId: run.id, code, refusal: reason } }
    });
  }

  /**
   * Fan-out attempt: one inner run per branch, submitted under collaboration-
   * scoped `{collaborationId}:{requestKey}:a{attempt}:b{index}` keys. Each
   * successful inner id is persisted before the next submit so a crash mid
   * fan-out can resume without duplicating work. Bindings already stored on
   * the branch are reused; P12 is not consulted again. New submissions carry
   * the persisted principal and the branch's agent pin, and inherit the
   * ORIGINAL sealed binding of a previous attempt for that agent (E01).
   */
  private async startBranchAttempt(
    run: OuterRunRecord,
    attempt: number,
    inherited: { single: ExecutionBinding | null; byAgent: Map<string, ExecutionBinding> }
  ): Promise<OuterRunRecord> {
    let current = run;
    const declared = current.branches ?? [];
    for (let index = 0; index < declared.length; index++) {
      const branch = (current.branches ?? declared)[index]!;
      if (branch.innerRunId) continue;
      const submitted = await this.runs.submit(
        {
          idempotencyKey: innerIdempotencyKey(
            current.collaborationId,
            current.requestKey,
            attempt,
            index
          ),
          prompt: branch.prompt ?? current.prompt,
          tools: branch.tools ?? []
        },
        {
          principal: this.executionPrincipal(current),
          agent: branch.binding
            ? { agentId: branch.agentId, installationId: branch.binding.installationId }
            : null,
          existingBinding: inherited.byAgent.get(branch.agentId) ?? null
        }
      );
      if (submitted.outcome === 'refused')
        return this.refusedOuter(current, submitted.reason, submitted.message);
      if (submitted.outcome === 'conflict') {
        return this.cas(current, {
          status: 'failed',
          failure: { code: 'payload_invalid', message: 'Inner submission digest conflict' },
          event: { type: 'run.failed', payload: { runId: run.id, code: 'payload_invalid' } }
        });
      }
      const branches: OuterBranch[] = (current.branches ?? declared).map(
        (candidate, candidateIndex) =>
          candidateIndex === index
            ? { ...candidate, innerRunId: submitted.run.id, status: 'queued' }
            : candidate
      );
      current = await this.cas(current, {
        branches,
        event: {
          type: 'run.branch_queued',
          payload: {
            runId: current.id,
            agentId: branch.agentId,
            innerRunId: submitted.run.id,
            attempt
          }
        }
      });
    }
    const branches = current.branches ?? declared;
    if (branches.some((branch) => branch.innerRunId === null)) {
      return this.cas(current, {
        status: 'failed',
        failure: { code: 'internal_error', message: 'Branch fan-out incomplete after recovery' },
        event: { type: 'run.failed', payload: { runId: run.id, code: 'internal_error' } }
      });
    }
    current = await this.cas(current, {
      status: 'queued',
      innerRunId: branches[0]!.innerRunId,
      attemptCount: attempt,
      branches,
      event: {
        type: 'run.queued',
        payload: {
          runId: run.id,
          attempt,
          branches: branches.map((branch) => ({
            agentId: branch.agentId,
            innerRunId: branch.innerRunId
          }))
        }
      }
    });
    current = await this.cas(current, {
      status: 'running',
      event: {
        type: 'run.started',
        payload: { runId: run.id, agents: branches.map((branch) => branch.agentId) }
      }
    });
    return current;
  }

  /**
   * Reconciles ONE known outer run against the inner authority ledger. This is
   * state convergence, not work discovery: the inner engine still finds work
   * exclusively through its own outbox.
   */
  async reconcile(runId: string): Promise<OuterRunRecord | null> {
    const run = await this.store.getOuterRun(runId);
    if (!run || isTerminalOuter(run.status)) return run;
    if (isWaitingStatus(run.status)) return run;
    if (run.status === 'received' || run.status === 'planning') {
      // Crash between createOuterRun and inner submission: restart the attempt.
      return this.startAttempt(run);
    }
    if (run.branches) return this.reconcileBranches(run);
    if (!run.innerRunId) return run;
    const inner = await this.runLedger.getRun(run.innerRunId);
    if (!inner) return run;
    if (inner.status === 'running' || inner.status === 'canceling' || inner.status === 'pending') {
      // cancelling and interrupted both record a stop intent: converge the
      // inner authority onto it (idempotent if the cancel already landed).
      if (run.status === 'cancelling' || run.status === 'interrupted')
        await this.runs.cancel(inner.id);
      return run;
    }
    switch (inner.status) {
      case 'succeeded':
        return this.cas(run, {
          status: 'succeeded',
          event: {
            type: 'run.succeeded',
            payload: { runId: run.id, innerRunId: inner.id, output: inner.output }
          }
        });
      case 'failed':
        return this.cas(run, {
          status: 'failed',
          failure: {
            code: mapInnerFailure(inner.failure?.code ?? 'internal_error'),
            message: inner.failure?.message ?? 'Inner run failed'
          },
          event: {
            type: 'run.failed',
            payload: { runId: run.id, innerRunId: inner.id, code: inner.failure?.code }
          }
        });
      case 'canceled':
        if (run.status === 'cancelling') {
          return this.cas(run, {
            status: 'cancelled',
            event: { type: 'run.cancelled', payload: { runId: run.id, via: 'convergence' } }
          });
        }
        // interrupted keeps its own state: the inner cancellation is expected.
        return run;
      default:
        return run;
    }
  }

  /**
   * Multi-branch convergence: reads every branch's inner authority run,
   * records per-branch transitions (with events), and joins:
   * all succeeded → outer succeeded with structured outputs; any failed after
   * at least one success → outer partial; otherwise failed, cancelling still-
   * active siblings. A cancelling outer settles cancelled once every branch
   * inner is settled. Old inner ids not on the current branch array are ignored.
   */
  private async reconcileBranches(run: OuterRunRecord): Promise<OuterRunRecord> {
    let current = run;
    const stopping = current.status === 'cancelling' || current.status === 'interrupted';
    let branches: OuterBranch[] = current.branches!;
    const innerById = new Map<string, RunRecord>();
    for (const branch of branches) {
      if (!branch.innerRunId) continue;
      const inner = await this.runLedger.getRun(branch.innerRunId);
      if (inner) innerById.set(branch.innerRunId, inner);
    }
    // Stop intent propagates to every active branch inner run first.
    if (stopping) {
      for (const branch of branches) {
        const inner = branch.innerRunId ? innerById.get(branch.innerRunId) : undefined;
        if (inner && INNER_ACTIVE.includes(inner.status)) await this.runs.cancel(inner.id);
      }
      if (current.status === 'interrupted') return current;
    }
    // Record branch transitions observed since the last pass, one event each.
    let failedBranch: { branch: OuterBranch; inner: RunRecord } | null = null;
    for (const branch of branches) {
      const inner = branch.innerRunId ? innerById.get(branch.innerRunId) : undefined;
      if (!inner) continue;
      const observed = branchStatusOf(inner.status);
      const output =
        inner.status === 'succeeded' ? (inner.output ?? null) : (branch.output ?? null);
      if (observed === branch.status && output === (branch.output ?? null)) continue;
      const updated = branches.map((candidate) =>
        candidate.agentId === branch.agentId
          ? { ...candidate, status: observed, output }
          : candidate
      );
      branches = updated;
      current = await this.cas(current, {
        branches: updated,
        event: {
          type: BRANCH_EVENT[observed],
          payload: {
            runId: current.id,
            agentId: branch.agentId,
            innerRunId: branch.innerRunId,
            output
          }
        }
      });
      if (observed === 'failed' && !failedBranch)
        failedBranch = { branch: { ...branch, status: observed, output }, inner };
    }
    if (current.status === 'cancelling') {
      const allSettled = branches.every((branch) => {
        const inner = branch.innerRunId ? innerById.get(branch.innerRunId) : undefined;
        return !inner || !INNER_ACTIVE.includes(inner.status);
      });
      if (allSettled)
        return this.cas(current, {
          status: 'cancelled',
          event: { type: 'run.cancelled', payload: { runId: current.id, via: 'convergence' } }
        });
      return current;
    }
    if (current.status !== 'running') return current;
    if (failedBranch) {
      for (const branch of branches) {
        const inner = branch.innerRunId ? innerById.get(branch.innerRunId) : undefined;
        if (inner && INNER_ACTIVE.includes(inner.status)) await this.runs.cancel(inner.id);
      }
      const join = joinBranchOutputs(current.branches ?? branches);
      const code = mapInnerFailure(failedBranch.inner.failure?.code ?? 'internal_error');
      const outerStatus = join.kind === 'partial' ? 'partial' : 'failed';
      return this.cas(current, {
        status: outerStatus,
        failure: {
          code,
          message:
            failedBranch.inner.failure?.message ?? `Branch ${failedBranch.branch.agentId} failed`
        },
        event: {
          type: outerStatus === 'partial' ? 'run.partial' : 'run.failed',
          payload: {
            runId: current.id,
            agentId: failedBranch.branch.agentId,
            innerRunId: failedBranch.branch.innerRunId,
            code: failedBranch.inner.failure?.code,
            join: join.items
          }
        }
      });
    }
    const allSucceeded = branches.every(
      (branch) =>
        branch.status === 'succeeded' ||
        (branch.innerRunId ? innerById.get(branch.innerRunId)?.status === 'succeeded' : false)
    );
    if (allSucceeded) {
      const joined = (current.branches ?? branches).map((branch) => {
        const inner = branch.innerRunId ? innerById.get(branch.innerRunId) : undefined;
        return {
          ...branch,
          status: 'succeeded' as const,
          output: branch.output ?? inner?.output ?? null
        };
      });
      const join = joinBranchOutputs(joined);
      return this.cas(current, {
        status: 'succeeded',
        branches: joined,
        event: {
          type: 'run.succeeded',
          payload: { runId: current.id, branches: joined.length, join: join.items }
        }
      });
    }
    return current;
  }

  /**
   * Background convergence for non-terminal outer runs (bounded). Called by
   * the gateway tick and safe after restart — all state lives in the store.
   */
  async reconcileAll(limit = 64): Promise<number> {
    const pending = await this.store.listOuterRuns({
      statuses: [
        'received',
        'planning',
        'queued',
        'running',
        'waiting_input',
        'paused',
        'interrupted',
        'cancelling'
      ],
      limit
    });
    let advanced = 0;
    for (const run of pending) {
      const before = run.status;
      const after = await this.reconcile(run.id);
      if (after && after.status !== before) advanced += 1;
    }
    return advanced;
  }

  /**
   * P19 batch 45 (channel run driver port): the legacy
   * CollaborationChannelDriver.Outcome projection. Reads the durable state of
   * one channel-admitted outer run and, for success outcomes, its answer text.
   * The answer is the inner authority run's durable output — the new-repo twin
   * of the legacy output.delta concatenation (the inner ledger is the only
   * authority on what the model produced; the outer record never copies it).
   * Returns null when the run is unknown to this scope.
   */
  async projectChannelOutcome(runId: string): Promise<ChannelRunProjection | null> {
    const run = await this.store.getOuterRun(runId);
    if (!run) return null;
    const failureCode = run.failure?.code ?? '';
    let answer = '';
    if (run.status === 'succeeded' || run.status === 'partial') {
      answer = await this.projectedAnswer(run);
    }
    return { state: run.status, answer, failureCode };
  }

  /** Answer text for a terminal success outcome, straight from the inner ledger. */
  private async projectedAnswer(run: OuterRunRecord): Promise<string> {
    if (run.branches) {
      const parts: string[] = [];
      for (const branch of run.branches) {
        const output =
          branch.output ??
          (branch.innerRunId ? ((await this.runLedger.getRun(branch.innerRunId))?.output ?? null) : null);
        if (output !== null && output.trim() !== '') parts.push(output.trim());
      }
      return parts.join('\n\n');
    }
    const innerId = run.continuationRunId ?? run.innerRunId;
    if (!innerId) return '';
    return (await this.runLedger.getRun(innerId))?.output ?? '';
  }

  async command(runId: string, command: OuterCommand): Promise<CommandOutcome> {
    let run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    const allowed = commandAllowed(command, run.status);
    if (!allowed.allowed) {
      // Repeated cancel on an already-cancelling run is idempotent acceptance.
      if (command === 'cancel' && run.status === 'cancelling') return { outcome: 'accepted', run };
      return { outcome: 'rejected', reason: allowed.reason! };
    }
    switch (command) {
      case 'cancel': {
        const active = await this.activeInnerIds(run);
        if (active.length) {
          run = await this.cas(run, {
            status: 'cancelling',
            event: { type: 'run.cancel_requested', payload: { runId: run.id } }
          });
          let allCancelledNow = true;
          for (const innerId of active) {
            const cancelInner = await this.runs.cancel(innerId);
            if (cancelInner.outcome !== 'canceled') allCancelledNow = false;
          }
          if (allCancelledNow) {
            run = await this.cas(run, {
              status: 'cancelled',
              event: { type: 'run.cancelled', payload: { runId: run.id, via: 'immediate' } }
            });
          }
        } else {
          run = await this.cas(run, {
            status: 'cancelled',
            event: { type: 'run.cancelled', payload: { runId: run.id, via: 'immediate' } }
          });
        }
        this.observe({
          layer: 'L1',
          level: 'info',
          component: 'collaboration',
          name: 'run.cancel',
          message: `Cancel: outer ${run.id} → ${run.status}`,
          runId: run.id,
          collaborationId: run.collaborationId
        });
        return { outcome: 'accepted', run };
      }
      case 'interrupt': {
        run = await this.cas(run, {
          status: 'interrupted',
          event: { type: 'run.interrupted', payload: { runId: run.id } }
        });
        for (const innerId of await this.activeInnerIds(run)) await this.runs.cancel(innerId);
        return { outcome: 'accepted', run };
      }
      case 'resume': {
        if (run.attemptCount >= run.maxAttempts)
          return { outcome: 'rejected', reason: 'attempts-exhausted' };
        const previousInners = await this.recordedInnerIds(run);
        run = await this.cas(run, {
          status: 'received',
          continuationRunId: run.innerRunId,
          event: {
            type: 'run.resumed',
            payload: { runId: run.id, continuationRunId: run.innerRunId, previousInners }
          }
        });
        return { outcome: 'accepted', run: await this.startAttempt(run) };
      }
      case 'retry': {
        if (run.attemptCount >= run.maxAttempts)
          return { outcome: 'rejected', reason: 'attempts-exhausted' };
        if (run.failure && !isRetryableFailure(run.failure.code))
          return { outcome: 'rejected', reason: 'failure-not-retryable' };
        const previousInners = await this.recordedInnerIds(run);
        for (const innerId of await this.activeInnerIds(run)) await this.runs.cancel(innerId);
        run = await this.cas(run, {
          status: 'received',
          failure: null,
          event: {
            type: 'run.retried',
            payload: { runId: run.id, attempt: run.attemptCount + 1, previousInners }
          }
        });
        return { outcome: 'accepted', run: await this.startAttempt(run) };
      }
      case 'pause':
        return {
          outcome: 'accepted',
          run: await this.cas(run, {
            status: 'paused',
            event: { type: 'run.paused', payload: { runId: run.id } }
          })
        };
      case 'continue':
        return {
          outcome: 'accepted',
          run: await this.cas(run, {
            status: 'running',
            event: { type: 'run.continued', payload: { runId: run.id } }
          })
        };
    }
  }

  /** Model-driven ask: pauses advancement until input arrives. */
  async askInput(runId: string, question: string): Promise<CommandOutcome> {
    const run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    if (run.status !== 'running') return { outcome: 'rejected', reason: 'not-running' };
    // Continuation semantics are defined for a single branch; multi-agent runs
    // answer through their own protocol later, not by freezing all branches.
    if (run.branches && run.branches.length > 1)
      return { outcome: 'rejected', reason: 'multi-branch-unsupported' };
    const updated = await this.cas(run, {
      status: 'waiting_input',
      waiting: { question, askedAt: this.now().toISOString(), kind: 'input' },
      event: { type: 'run.waiting_input', payload: { runId: run.id, question } }
    });
    // The current attempt stops while waiting; a continuation attempt starts
    // when the input arrives. Explicit protocol stop, not a disconnect.
    if (updated.innerRunId) {
      const inner = await this.runLedger.getRun(updated.innerRunId);
      if (inner && ['pending', 'running', 'canceling'].includes(inner.status))
        await this.runs.cancel(updated.innerRunId);
    }
    return { outcome: 'accepted', run: updated };
  }

  /** Resolves waiting_input: records the answer and starts a continuation attempt. */
  async submitInput(
    runId: string,
    input: { authorId: string; answer: string }
  ): Promise<CommandOutcome> {
    let run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    if (run.status !== 'waiting_input') return { outcome: 'rejected', reason: 'not-waiting-input' };
    if (run.waiting?.kind === 'approval')
      return { outcome: 'rejected', reason: 'waiting-approval' };
    await this.store.postMessage({
      messageId: this.makeId('msg'),
      collaborationId: run.collaborationId,
      threadId: MAIN_THREAD_ID,
      type: 'text',
      authorType: 'human',
      authorId: input.authorId,
      replyTo: null,
      content: input.answer,
      now: this.now()
    });
    run = await this.cas(run, {
      status: 'received',
      continuationRunId: run.innerRunId,
      prompt: `${run.prompt}\n\n[User input]\n${input.answer}`,
      waiting: null,
      event: {
        type: 'run.input_received',
        payload: { runId: run.id, continuationRunId: run.innerRunId }
      }
    });
    return { outcome: 'accepted', run: await this.startAttempt(run) };
  }

  /**
   * Durable approval pause (baseline waiting_approval). Multi-branch runs reject
   * the same way as askInput; P06 maps approval.decide onto decideApproval.
   */
  async askApproval(runId: string, question: string): Promise<CommandOutcome> {
    const run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    if (run.status !== 'running') return { outcome: 'rejected', reason: 'not-running' };
    if (run.branches && run.branches.length > 1)
      return { outcome: 'rejected', reason: 'multi-branch-unsupported' };
    const updated = await this.cas(run, {
      status: 'waiting_input',
      waiting: { question, askedAt: this.now().toISOString(), kind: 'approval' },
      event: { type: 'run.waiting_approval', payload: { runId: run.id, question } }
    });
    if (updated.innerRunId) {
      const inner = await this.runLedger.getRun(updated.innerRunId);
      if (inner && INNER_ACTIVE.includes(inner.status)) await this.runs.cancel(updated.innerRunId);
    }
    return { outcome: 'accepted', run: updated };
  }

  async decideApproval(
    runId: string,
    decision: { authorId: string; approved: boolean; note?: string }
  ): Promise<CommandOutcome> {
    let run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    if (run.status !== 'waiting_input' || run.waiting?.kind !== 'approval')
      return { outcome: 'rejected', reason: 'not-waiting-approval' };
    if (!decision.approved) {
      return {
        outcome: 'accepted',
        run: await this.cas(run, {
          status: 'cancelled',
          waiting: null,
          event: {
            type: 'run.approval_rejected',
            payload: { runId: run.id, authorId: decision.authorId, note: decision.note ?? null }
          }
        })
      };
    }
    run = await this.cas(run, {
      status: 'received',
      continuationRunId: run.innerRunId,
      waiting: null,
      event: {
        type: 'run.approval_granted',
        payload: { runId: run.id, authorId: decision.authorId, continuationRunId: run.innerRunId }
      }
    });
    return { outcome: 'accepted', run: await this.startAttempt(run) };
  }

  /**
   * Collaboration rewind: drop the current attempt, keep prior inner ids as
   * continuation facts, and start a fresh attempt. Old inner completions cannot
   * advance the new generation because innerRunId/branches are replaced.
   */
  async rewind(runId: string): Promise<CommandOutcome> {
    let run = await this.store.getOuterRun(runId);
    if (!run) return { outcome: 'rejected', reason: 'run-missing' };
    if (run.status === 'succeeded') return { outcome: 'rejected', reason: 'run-terminal' };
    if (run.status === 'cancelling') return { outcome: 'rejected', reason: 'already-cancelling' };
    if (run.attemptCount >= run.maxAttempts && isTerminalOuter(run.status))
      return { outcome: 'rejected', reason: 'attempts-exhausted' };
    if (run.failure && !isRetryableFailure(run.failure.code) && isTerminalOuter(run.status))
      return { outcome: 'rejected', reason: 'failure-not-retryable' };
    const previousInners = this.recordedInnerIds(run);
    for (const innerId of await this.activeInnerIds(run)) await this.runs.cancel(innerId);
    if (!isTerminalOuter(run.status) && run.status !== 'interrupted' && run.status !== 'received') {
      run = await this.cas(run, {
        status: 'interrupted',
        event: {
          type: 'run.rewound',
          payload: { runId: run.id, previousInners, phase: 'barrier' }
        }
      });
    }
    if (run.status !== 'received') {
      run = await this.cas(run, {
        status: 'received',
        continuationRunId: run.innerRunId,
        failure: null,
        waiting: null,
        event: {
          type: 'run.rewound',
          payload: { runId: run.id, previousInners, phase: 'rebirth' }
        }
      });
    }
    return { outcome: 'accepted', run: await this.startAttempt(run) };
  }

  /** Inner run ids recorded on the outer row (active or settled). */
  private recordedInnerIds(run: OuterRunRecord): string[] {
    const ids = run.branches
      ? run.branches.map((branch) => branch.innerRunId).filter((id): id is string => id !== null)
      : run.innerRunId
        ? [run.innerRunId]
        : [];
    return ids;
  }

  /** Inner run ids of every still-active branch (or the single inner run). */
  private async activeInnerIds(run: OuterRunRecord): Promise<string[]> {
    const ids = run.branches
      ? run.branches.map((branch) => branch.innerRunId).filter((id): id is string => id !== null)
      : run.innerRunId
        ? [run.innerRunId]
        : [];
    const active: string[] = [];
    for (const id of ids) {
      const inner = await this.runLedger.getRun(id);
      if (inner && INNER_ACTIVE.includes(inner.status)) active.push(id);
    }
    return active;
  }

  /** Optimistic write with bounded retry; returns the updated record. */
  private async cas(run: OuterRunRecord, patch: OuterPatch): Promise<OuterRunRecord> {
    let current = run;
    let nextPatch = patch;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (isTerminalOuter(current.status) && !nextPatch.status) return current;
      try {
        const updated = await this.store.updateOuterRun(
          current.id,
          current.version,
          nextPatch,
          this.now()
        );
        if (updated) return updated;
      } catch (error) {
        const reloaded = await this.store.getOuterRun(current.id);
        if (reloaded && isTerminalOuter(reloaded.status)) return reloaded;
        throw error;
      }
      const reloaded = await this.store.getOuterRun(current.id);
      if (!reloaded) throw new Error(`Outer run vanished: ${current.id}`);
      if (isTerminalOuter(reloaded.status)) return reloaded;
      if (
        nextPatch.status &&
        nextPatch.status !== reloaded.status &&
        !canTransitionOuter(reloaded.status, nextPatch.status)
      )
        return reloaded;
      if (nextPatch.branches && reloaded.branches) {
        nextPatch = {
          ...nextPatch,
          branches: mergeBranches(reloaded.branches, nextPatch.branches)
        };
      }
      current = reloaded;
    }
    throw new Error(`Optimistic write contention on outer run ${run.id}`);
  }
}
