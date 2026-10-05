import { createHash } from 'node:crypto';
import {
  modelSelectionValue,
  type ModelSubmissionReference,
  type RunContextReference
} from '@keeco/agent-runtime';

/**
 * Pure collaboration domain: outer run state machine, command preconditions,
 * participant rules and failure retryability. No I/O, no clock, no platform
 * branches. Observable semantics come from the collaboration baseline
 * (docs/migration/collaboration-baseline.md §4); the inner agent-runtime run
 * remains the execution authority — this layer coordinates and records.
 */

/**
 * 'conversation' (session unification U1): the plain-form session — the
 * assistant runtime logic executing inside collaboration mode with no
 * resident 成果/事项/成员 structures. It lists through the session surface
 * only (see PgCollaborationStore.listCollaborations).
 */
export type CollaborationKind = 'personal' | 'group' | 'task' | 'conversation';
export type CollaborationPurpose = 'general' | 'conversion' | 'automation' | 'plain';

export type PrincipalType = 'human' | 'agent' | 'service';
export type ParticipantRole = 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer';
export type ParticipantScope = 'collaboration' | 'plan' | 'task';
export type ParticipantStatus = 'active' | 'invited' | 'removed';

export type MessageType =
  'text' | 'proposal' | 'decision' | 'question' | 'task_update' | 'artifact' | 'system_notice';

/** Outer run status — the user-visible lifecycle. */
export type OuterStatus =
  | 'received'
  | 'planning'
  | 'queued'
  | 'running'
  | 'waiting_input'
  | 'paused'
  | 'interrupted'
  | 'cancelling'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'cancelled';

const OUTER_TERMINALS: OuterStatus[] = ['succeeded', 'partial', 'failed', 'cancelled'];

export function isTerminalOuter(status: OuterStatus): boolean {
  return OUTER_TERMINALS.includes(status);
}

/**
 * Legal outer transitions. received → planning → queued → running models the
 * user-message execution; waiting_input/paused/interrupting-style detours and
 * retry/resume returns to received are part of the preserved contract. The
 * retryable terminals (partial/failed/cancelled) admit exactly one rebirth
 * edge back to received; succeeded is fully settled. Every state that can
 * hold an active inner run also admits the terminal targets, because the
 * inner ledger is the execution authority and its settled facts must always
 * be recordable (reconcile convergence).
 */
const OUTER_TRANSITIONS: Record<OuterStatus, OuterStatus[]> = {
  received: ['planning', 'cancelling', 'cancelled', 'interrupted'],
  planning: ['queued', 'cancelling', 'cancelled', 'interrupted', 'failed'],
  queued: ['running', 'cancelling', 'cancelled', 'interrupted', 'failed', 'succeeded', 'partial'],
  running: [
    'waiting_input',
    'paused',
    'interrupted',
    'cancelling',
    'succeeded',
    'partial',
    'failed',
    'cancelled'
  ],
  waiting_input: [
    'received',
    'running',
    'interrupted',
    'cancelling',
    'cancelled',
    'succeeded',
    'partial',
    'failed'
  ],
  paused: ['running', 'interrupted', 'cancelling', 'cancelled', 'succeeded', 'partial', 'failed'],
  interrupted: ['received', 'cancelling', 'cancelled'],
  cancelling: ['cancelled', 'succeeded', 'partial', 'failed'],
  succeeded: [],
  partial: ['received'],
  failed: ['received'],
  cancelled: ['received']
};

export function canTransitionOuter(from: OuterStatus, to: OuterStatus): boolean {
  return OUTER_TRANSITIONS[from].includes(to);
}

export type OuterCommand = 'cancel' | 'interrupt' | 'resume' | 'retry' | 'pause' | 'continue';

/** Command precondition matrix from the baseline §4 table. */
export function commandAllowed(
  command: OuterCommand,
  status: OuterStatus
): { allowed: boolean; reason?: string } {
  switch (command) {
    case 'cancel':
      if (isTerminalOuter(status)) return { allowed: false, reason: 'run-terminal' };
      return { allowed: true };
    case 'interrupt':
      if (isTerminalOuter(status)) return { allowed: false, reason: 'run-terminal' };
      if (status === 'cancelling') return { allowed: false, reason: 'already-cancelling' };
      return { allowed: true };
    case 'resume':
      if (status !== 'interrupted') return { allowed: false, reason: 'not-interrupted' };
      return { allowed: true };
    case 'retry':
      // succeeded never re-enters; the other terminals retry back to received.
      if (status === 'succeeded') return { allowed: false, reason: 'run-terminal' };
      if (!['failed', 'partial', 'cancelled'].includes(status))
        return { allowed: false, reason: 'not-retryable-status' };
      return { allowed: true };
    case 'pause':
      if (status !== 'running') return { allowed: false, reason: 'not-running' };
      return { allowed: true };
    case 'continue':
      if (status !== 'paused') return { allowed: false, reason: 'not-paused' };
      return { allowed: true };
  }
}

export type OuterFailureCode =
  // Inherited from the inner agent run, mapped by retryability.
  | 'model_unavailable'
  | 'budget_exhausted'
  | 'unknown_side_effect'
  | 'internal_error'
  // Collaboration-level classes; these four are never retried.
  | 'auth_invalid'
  | 'config_invalid'
  | 'quota_exceeded'
  | 'payload_invalid';

const NON_RETRYABLE: OuterFailureCode[] = [
  'budget_exhausted',
  'unknown_side_effect',
  'auth_invalid',
  'config_invalid',
  'quota_exceeded',
  'payload_invalid'
];

export function isRetryableFailure(code: OuterFailureCode): boolean {
  return !NON_RETRYABLE.includes(code);
}

/** Durable waits that must not be advanced by inner cancellation or join. */
export function isWaitingStatus(status: OuterStatus): boolean {
  return status === 'waiting_input';
}

/** Parallel branch state on a multi-agent outer run (null = single branch). */
export type OuterBranchStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

const BRANCH_RANK: Record<OuterBranchStatus, number> = {
  queued: 0,
  running: 1,
  succeeded: 2,
  failed: 2,
  cancelled: 2
};

export function isTerminalBranch(status: OuterBranchStatus): boolean {
  return BRANCH_RANK[status] === 2;
}

/** Branch status may only stay put or advance; terminals never regress. */
export function canAdvanceBranch(from: OuterBranchStatus, to: OuterBranchStatus): boolean {
  if (from === to) return true;
  if (isTerminalBranch(from)) return false;
  return BRANCH_RANK[to] >= BRANCH_RANK[from];
}

export interface OuterBranch {
  /** Free-form agent identity supplied at submission (e.g. 'researcher'). */
  agentId: string;
  /** Inner agent-runtime run executing this branch; null before submission. */
  innerRunId: string | null;
  status: OuterBranchStatus;
  /** Bound prompt used for the inner run; recovery must reuse this, not re-invent. */
  prompt?: string;
  /** Bound tool ids from published Agent config (P12); empty until resolved. */
  tools?: string[];
  /**
   * Agent pin snapshot (E01): the installation/release/revision the branch was
   * resolved through. Rebuilds and retries inherit it — a new publication can
   * never drift an accepted branch onto a different release.
   */
  binding?: BranchAgentBinding | null;
  /** Inner output captured at join; null while the branch is unfinished. */
  output?: string | null;
}

/** Pinned agent facts captured at branch resolution (E01). */
export interface BranchAgentBinding {
  installationId: string;
  installationVersion: number;
  releaseId: string;
  revisionId: string;
  revisionDigest: string;
}

/**
 * Merge a contended branch write into the stored array. Status only advances,
 * innerRunId/output once set are kept, and submission order is preserved.
 */
export function mergeBranches(current: OuterBranch[], incoming: OuterBranch[]): OuterBranch[] {
  const updates = new Map(incoming.map((branch) => [branch.agentId, branch]));
  return current.map((previous) => {
    const next = updates.get(previous.agentId);
    if (!next) return previous;
    const status = canAdvanceBranch(previous.status, next.status) ? next.status : previous.status;
    const prompt = next.prompt ?? previous.prompt;
    const tools = next.tools ?? previous.tools;
    const binding = next.binding ?? previous.binding;
    const merged: OuterBranch = {
      agentId: previous.agentId,
      innerRunId: next.innerRunId ?? previous.innerRunId,
      status,
      output: next.output ?? previous.output ?? null
    };
    if (prompt !== undefined) merged.prompt = prompt;
    if (tools !== undefined) merged.tools = tools;
    if (binding !== undefined) merged.binding = binding;
    return merged;
  });
}

export interface BranchJoinItem {
  agentId: string;
  status: OuterBranchStatus;
  output: string | null;
}

export interface BranchJoin {
  kind: 'full' | 'partial' | 'none';
  items: BranchJoinItem[];
}

/** Structured join of branch outputs. Repeating the same prompt is not a join. */
export function joinBranchOutputs(branches: OuterBranch[]): BranchJoin {
  const items = branches.map((branch) => ({
    agentId: branch.agentId,
    status: branch.status,
    output: branch.output ?? null
  }));
  const succeeded = items.filter((item) => item.status === 'succeeded').length;
  if (succeeded === 0) return { kind: 'none', items };
  if (succeeded === items.length) return { kind: 'full', items };
  return { kind: 'partial', items };
}

export interface RequestDigestInput {
  runtimeMode?: OuterRuntimeModeBinding;
  thinkingEffort?: 'low' | 'standard' | 'high';
  speedPreference?: 'fast' | 'balanced' | 'stable';
  modelParameters?: import('@keeco/agent-runtime').ModelParameterSelections;
  modelParameterProfileRevision?: string;
  model?: ModelSubmissionReference;
  tenantId: string;
  workspaceId: string;
  collaborationId: string;
  prompt: string;
  approvalMode?: 'always_ask' | 'on_demand' | 'full_access';
  contextPolicy?: 'smart' | 'isolated' | 'explicit';
  agents?: string[] | null;
  agentRevisions?: { agentId: string; revisionId: string; revisionDigest: string }[];
  agentPlugins?: { agentId: string; plugins: Record<string, unknown>[] }[];
  /** Submitting principal (E01): same requestKey from another principal is a conflict. */
  principal?: { kind: 'user' | 'service'; id: string; source: string } | null;
}

/** Stable agent-set for digest comparison; submission order is not semantic. */
export function canonicalizeAgents(agents: string[] | undefined | null): string[] | null {
  if (!agents || agents.length === 0) return null;
  return [...agents].sort();
}

/**
 * Semantic request digest: collaboration, tenant/workspace scope, prompt, Agent
 * set and submitting principal (E01). requestKey identity is the unique row;
 * digest mismatch is conflict — a different principal can never replay a key.
 */
export function requestDigest(input: RequestDigestInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        collaborationId: input.collaborationId,
        prompt: input.prompt,
        ...(input.runtimeMode ? { runtimeMode: input.runtimeMode } : {}),
        ...(input.thinkingEffort ? { thinkingEffort: input.thinkingEffort } : {}),
        ...(input.speedPreference ? { speedPreference: input.speedPreference } : {}),
        ...(input.modelParameters
          ? {
              modelParameters: Object.fromEntries(
                Object.entries(input.modelParameters).sort(([a], [b]) =>
                  a < b ? -1 : a > b ? 1 : 0
                )
              )
            }
          : {}),
        ...(input.modelParameterProfileRevision
          ? { modelParameterProfileRevision: input.modelParameterProfileRevision }
          : {}),
        ...(input.model ? { model: modelSelectionValue(input.model) } : {}),
        agents: canonicalizeAgents(input.agents),
        ...(input.agentRevisions
          ? {
              agentRevisions: [...input.agentRevisions].sort((a, b) =>
                a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0
              )
            }
          : {}),
        ...(input.agentPlugins
          ? {
              agentPlugins: [...input.agentPlugins]
                .sort((a, b) => (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0))
                .map((entry) => ({
                  agentId: entry.agentId,
                  plugins: [...entry.plugins].sort((a, b) =>
                    String(a['pluginKey']).localeCompare(String(b['pluginKey']))
                  )
                }))
            }
          : {}),
        principal: input.principal ?? null,
        ...(input.contextPolicy && input.contextPolicy !== 'smart'
          ? { contextPolicy: input.contextPolicy }
          : {}),
        ...(input.approvalMode ? { approvalMode: input.approvalMode } : {})
      })
    )
    .digest('hex');
}

/**
 * Inner-run idempotency key. Collaboration is part of the scope so the same
 * client requestKey can be reused in another collaboration without colliding.
 */
export function innerIdempotencyKey(
  collaborationId: string,
  requestKey: string,
  attempt: number,
  branchIndex?: number
): string {
  const base = `${collaborationId}:${requestKey}:a${attempt}`;
  return branchIndex === undefined ? base : `${base}:b${branchIndex}`;
}

/**
 * Durable wait descriptor (P06). interactionId/expectedVersion bind a pending
 * input or approval request to one exact run generation so a late or stale
 * answer can never resolve a newer wait: expectedVersion is the outer run
 * version at ask time and every state change bumps it.
 */
export interface OuterRunWaiting {
  question: string;
  askedAt: string;
  kind?: 'input' | 'approval';
  /** Durable identity of the pending interaction, issued at ask time. */
  interactionId?: string;
  /** Outer run version when the wait was raised; answers must match it. */
  expectedVersion?: number;
  /** Exact native intent; approval never restarts or substitutes this call. */
  nativeCall?: {
    runId: string;
    callId: string;
    requestDigest: string;
    capabilityId: string;
    preview: string;
    previewTruncated: boolean;
  };
}

export interface OuterRunRecord {
  /** Exact server-resolved orchestration semantics selected at admission. */
  runtimeMode?: OuterRuntimeModeBinding;
  /** Authorized choice sealed before admission; absent on historical/default runs. */
  model?: ModelSubmissionReference;
  context?: RunContextReference;
  /** User-selected Document revisions sealed at admission, never model arguments. */
  officeReviews?: OfficeRunReview[];
  id: string;
  collaborationId: string;
  tenantId: string;
  workspaceId: string;
  requestKey: string;
  requestDigest: string;
  /**
   * Submitting principal (E01), persisted atomically with the outer run:
   * retry/waiting_input/resume/rewind and branch rebuilds inherit it, and
   * recovery never needs a Cookie or a process Map to know who ran this.
   */
  principal: OuterRunPrincipal | null;
  /** Undefined preserves the policy of historical submissions. */
  approvalMode?: 'always_ask' | 'on_demand' | 'full_access';
  status: OuterStatus;
  attemptCount: number;
  maxAttempts: number;
  prompt: string;
  /** Primary (single-branch) inner run; equals branches[0] on multi runs. */
  innerRunId: string | null;
  continuationRunId: string | null;
  /** Present only for multi-agent parallel submissions. */
  branches: OuterBranch[] | null;
  failure: { code: OuterFailureCode; message: string } | null;
  /** Present while waiting_input or waiting_approval. */
  waiting: OuterRunWaiting | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Browser-safe value shape; Office validates its per-format semantics. */
export interface OfficeRunReview {
  documentId: string;
  version: number;
  digest: string;
  format: string;
  slideId?: string;
  elementId?: string;
  blockId?: string;
  sheetId?: string;
  cell?: string;
  range?: string;
  startCharacter?: number;
  endCharacter?: number;
  page?: number;
  region?: {
    coordinateSpace: string;
    xMinPt: number;
    yMinPt: number;
    xMaxPt: number;
    yMaxPt: number;
  };
  annotationId?: string;
}

export interface OuterRuntimeModeBinding {
  key: string;
  packageKey: string;
  revision: string;
}

/** Lean persisted principal on the outer run (E01). */
export interface OuterRunPrincipal {
  subjectKind: 'user' | 'service';
  subjectId: string;
  source: string;
}

export interface CollaborationRecord {
  id: string;
  tenantId: string;
  workspaceId: string;
  kind: CollaborationKind;
  purpose: CollaborationPurpose;
  title: string;
  /**
   * US08 re-root: the unified session that owns admission and execution
   * facts for this collaboration, or null while it still runs standalone
   * under the legacy root. Binding is one-way (a collaboration never moves
   * to a second session) — 协作加入不换会话. Binding FACTS live in the
   * session event log; this pointer is authoritative for routing only.
   */
  sessionId: string | null;
  /** Optimistic-concurrency counter; the legacy rename CAS reads and bumps it. */
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ParticipantRecord {
  /** Present after the work-coordination migration; changes revoke old task assignments/reviews. */
  membershipVersion?: number;
  id: string;
  collaborationId: string;
  principalType: PrincipalType;
  principalId: string;
  role: ParticipantRole;
  participantScope: ParticipantScope;
  status: ParticipantStatus;
  addedBy: string;
  reason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageRecord {
  id: string;
  collaborationId: string;
  threadId: string;
  seq: number;
  type: MessageType;
  authorType: PrincipalType;
  authorId: string;
  replyTo: string | null;
  content: string;
  withdrawnAt: Date | null;
  createdAt: Date;
}

export interface CollaborationEventRow {
  collaborationId: string;
  seq: number;
  type: string;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

export const MAIN_THREAD_ID = ':main';

export type AddParticipantInput = {
  collaborationId: string;
  principalType: PrincipalType;
  principalId: string;
  role: ParticipantRole;
  participantScope: ParticipantScope;
  /** Principal identity of the actor issuing the add, typed like the target. */
  actorType: PrincipalType;
  actorId: string;
  reason?: string;
};

/**
 * Participant admission rules from the baseline §1: an agent may only add
 * another agent as contributor@task with a reason; humans may invite anyone.
 */
export function checkAddParticipant(input: AddParticipantInput): {
  allowed: boolean;
  reason?: string;
} {
  if (input.actorType === 'agent') {
    if (input.principalType !== 'agent')
      return { allowed: false, reason: 'agent-can-only-add-agent' };
    if (input.role !== 'contributor')
      return { allowed: false, reason: 'agent-adds-contributor-only' };
    if (input.participantScope !== 'task')
      return { allowed: false, reason: 'agent-adds-at-task-scope' };
    if (!input.reason || input.reason.trim().length === 0)
      return { allowed: false, reason: 'agent-add-requires-reason' };
  }
  return { allowed: true };
}

export function participantStatusOnAdd(actorType: PrincipalType): ParticipantStatus {
  // Human invitations land as invited (notification + system_notice follow);
  // agent/service principals are operational and start active.
  return actorType === 'human' ? 'invited' : 'active';
}

/**
 * Mutating actions gated by participant role (S2). Reads stay tenant-wide for
 * authenticated users; only writes are role-gated. `invited` counts as a
 * member until an invitation-acceptance flow exists — `removed` never counts.
 */
export type CollaborationAction =
  | 'message.post'
  | 'message.withdraw'
  | 'participant.add'
  | 'run.submit'
  | 'run.command'
  | 'run.input';

const ROLE_ACTIONS: Record<ParticipantRole, readonly CollaborationAction[]> = {
  owner: [
    'message.post',
    'message.withdraw',
    'participant.add',
    'run.submit',
    'run.command',
    'run.input'
  ],
  coordinator: [
    'message.post',
    'message.withdraw',
    'participant.add',
    'run.submit',
    'run.command',
    'run.input'
  ],
  contributor: ['message.post', 'run.submit', 'run.command', 'run.input'],
  reviewer: ['message.post'],
  observer: []
};

export function roleAllowed(role: ParticipantRole, action: CollaborationAction): boolean {
  return ROLE_ACTIONS[role].includes(action);
}

export const MESSAGE_MAX_RUNES = 65_536;

export function validMessageContent(content: string): boolean {
  return content.length > 0 && content.length <= MESSAGE_MAX_RUNES;
}

// ---------------------------------------------------------------------------
// Entry plans (P06: plan.draft / plan.get / plan.confirm)
// ---------------------------------------------------------------------------

/** Versioned plan identity the legacy client echoes back verbatim. */
export interface EntryPlanRef {
  planId: string;
  planRevision: number;
  digest: string;
}

/**
 * Durable entry plan: one revision of a drafted execution plan. Revisions are
 * immutable; a re-draft with an `expected` ref creates the next revision whose
 * supersedes points at it. Confirmation binds exactly one outer run — the CAS
 * on confirmedRunId makes plan.confirm idempotent across retries.
 */
export interface EntryPlanRecord {
  planId: string;
  planRevision: number;
  digest: string;
  collaborationId: string;
  tenantId: string;
  workspaceId: string;
  /** Idempotency key from plan.draft; unique per collaboration. */
  requestKey: string;
  /** Original normalized request; absent on historical rows, never guessed. */
  requestDigest?: string;
  supersedes: EntryPlanRef | null;
  /** Closed content envelope mirrored to the legacy EntryPlan wire shape. */
  content: Record<string, unknown>;
  createdAt: Date;
  confirmedRunId: string | null;
  confirmedAt: Date | null;
}

/** Canonical JSON with sorted keys so the digest is implementation-stable. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Entry plan digest: covers the plan identity, revision and full content, so
 * two revisions of one plan never share a digest (the legacy client requires
 * supersedes.digest !== ref.digest) and a tampered ref never confirms.
 */
export function entryPlanDigest(
  planId: string,
  planRevision: number,
  content: Record<string, unknown>
): string {
  return `sha256:${createHash('sha256')
    .update(canonicalJson({ planId, planRevision, content }))
    .digest('hex')}`;
}

export function entryPlanRequestDigest(input: Record<string, unknown>): string {
  return `sha256:${createHash('sha256')
    .update(canonicalJson({ kind: 'entry-plan-request/v1', input }))
    .digest('hex')}`;
}

/** Both stores enforce this under the same serialization as confirmation. */
export function canAppendEntryPlan(plan: EntryPlanRecord, head: EntryPlanRecord | null): boolean {
  if (entryPlanDigest(plan.planId, plan.planRevision, plan.content) !== plan.digest) return false;
  if (!plan.supersedes) return head === null && plan.planRevision === 1;
  return (
    !!head &&
    head.collaborationId === plan.collaborationId &&
    head.tenantId === plan.tenantId &&
    head.workspaceId === plan.workspaceId &&
    head.planId === plan.supersedes.planId &&
    entryPlanDigest(head.planId, head.planRevision, head.content) === head.digest &&
    head.digest === plan.supersedes.digest &&
    head.planRevision === plan.supersedes.planRevision &&
    plan.planRevision === head.planRevision + 1
  );
}

/**
 * Approval decision digest (P06): the server issues per-action digests in the
 * run view's approve/reject actions and verifies the echo on approval.decide,
 * so a decision is provably bound to one interaction at one run version.
 */
export function approvalDecisionDigest(input: {
  runId: string;
  interactionId: string;
  expectedVersion: number;
  decisionKey: 'approve' | 'reject';
}): string {
  return createHash('sha256')
    .update(
      `keeco-approval:${input.runId}:${input.interactionId}:${input.expectedVersion}:${input.decisionKey}`
    )
    .digest('hex');
}
