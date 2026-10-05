import type {
  AddParticipantInput,
  CollaborationEventRow,
  CollaborationKind,
  CollaborationPurpose,
  CollaborationRecord,
  EntryPlanRecord,
  EntryPlanRef,
  MessageRecord,
  MessageType,
  OuterBranch,
  OuterFailureCode,
  OuterRunPrincipal,
  OuterRunRecord,
  OuterRunWaiting,
  OuterStatus,
  ParticipantRecord
} from './domain.js';
import { canTransitionOuter, isTerminalOuter } from './domain.js';
import type { CollaborationWorkStore } from './work.js';
import type {
  CollaborationContextItem,
  CollaborationContextSnapshot,
  CollaborationContextProjection
} from './context.js';

/**
 * Persistence port for the collaboration coordination layer. Mutations append
 * their events in the same transaction as the state change; the event log is
 * monotonic per collaboration and is the replay source (EventsAfter).
 * The inner agent-runtime ledger stays the execution authority.
 */

export interface CollabScope {
  tenantId: string;
  workspaceId: string;
}

export type CreateCollaborationInput = CollabScope & {
  collaborationId: string;
  kind: CollaborationKind;
  purpose: CollaborationPurpose;
  title: string;
  ownerId: string;
  /** US08: create directly bound to a unified session (re-rooted births). */
  sessionId?: string | null;
  now: Date;
};

export type BindSessionResult =
  | { outcome: 'bound'; record: CollaborationRecord }
  | { outcome: 'already_bound'; record: CollaborationRecord }
  /** Root stability: a bound collaboration never moves to another session. */
  | { outcome: 'bound_elsewhere'; record: CollaborationRecord }
  | { outcome: 'not_found' }
  /** Service-level gate: the actor is not an active owner participant. */
  | { outcome: 'rejected'; reason: string };

export type AddParticipantResult =
  | { outcome: 'added'; participant: ParticipantRecord }
  | { outcome: 'duplicate'; participant: ParticipantRecord }
  | { outcome: 'rejected'; reason: string };

export type PostMessageResult =
  { outcome: 'posted'; message: MessageRecord } | { outcome: 'rejected'; reason: string };

export interface OuterPatch {
  status?: OuterStatus;
  innerRunId?: string | null;
  continuationRunId?: string | null;
  failure?: { code: OuterFailureCode; message: string } | null;
  waiting?: OuterRunWaiting | null;
  attemptCount?: number;
  prompt?: string;
  /** Branch array replacement (multi-agent runs); each write is a full array. */
  branches?: OuterBranch[] | null;
  event?: { type: string; payload: Record<string, unknown> };
}

export interface EventsPage {
  events: CollaborationEventRow[];
  cursor: number;
  head: number;
}

export type RenameCollaborationResult =
  | { outcome: 'renamed'; record: CollaborationRecord; event: CollaborationEventRow }
  | { outcome: 'version-mismatch'; record: CollaborationRecord }
  | { outcome: 'not-found' };

export interface CreateOuterRunInput {
  runtimeMode?: OuterRunRecord['runtimeMode'];
  model?: OuterRunRecord['model'];
  officeReviews?: OuterRunRecord['officeReviews'];
  runId: string;
  collaborationId: string;
  scope: CollabScope;
  requestKey: string;
  requestDigest: string;
  maxAttempts: number;
  prompt: string;
  principal?: OuterRunPrincipal | null;
  approvalMode?: OuterRunRecord['approvalMode'];
  captureContext?: boolean;
  contextPolicy?: CollaborationContextSnapshot['policy'];
  branches?: OuterBranch[] | null;
  now: Date;
}

export type CreateOuterRunResult =
  | { outcome: 'created'; run: OuterRunRecord }
  | { outcome: 'duplicate'; run: OuterRunRecord }
  | { outcome: 'conflict'; run: OuterRunRecord };

export interface AdmitEntryPlanInput {
  ref: EntryPlanRef;
  run: CreateOuterRunInput;
}

export type AdmitEntryPlanResult =
  | { outcome: 'admitted'; plan: EntryPlanRecord; run: OuterRunRecord; created: boolean }
  | { outcome: 'rejected'; reason: string };

export interface CollaborationStore extends CollaborationWorkStore {
  createCollaboration(input: CreateCollaborationInput): Promise<CollaborationRecord>;

  /**
   * US08 re-root: bind a standalone collaboration to the unified session that
   * now owns its admission and execution facts. Idempotent for the same
   * session; a different session is refused (the root never moves).
   */
  bindSession(input: {
    collaborationId: string;
    sessionId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<BindSessionResult>;

  /** Atomically bind a first-turn request digest to a generated collaboration ID. */
  claimImplicitCollaboration(
    input: CreateCollaborationInput,
    requestDigest: string,
    legacyId: string
  ): Promise<{ record: CollaborationRecord; created: boolean }>;

  getCollaboration(collaborationId: string): Promise<CollaborationRecord | null>;

  /**
   * Legacy rename (P19 batch 24): optimistic write guarded by the stored
   * version — title updates only while `version` still matches, bumping the
   * counter and appending a `collaboration.renamed` event in the same
   * transaction. `expectedTitle`, when given, must also match the current
   * title (same conflict outcome as a version miss).
   */
  renameCollaboration(input: {
    collaborationId: string;
    title: string;
    expectedVersion: number;
    expectedTitle?: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<RenameCollaborationResult>;

  listCollaborations(
    scope: CollabScope,
    options: { limit: number; afterCreatedAt?: Date; afterId?: string; memberId?: string }
  ): Promise<CollaborationRecord[]>;

  removeParticipant(input: {
    collaborationId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<ParticipantRecord | null>;

  addParticipant(
    input: AddParticipantInput & { participantId: string; now: Date }
  ): Promise<AddParticipantResult>;

  listParticipants(collaborationId: string): Promise<ParticipantRecord[]>;

  postMessage(input: {
    messageId: string;
    collaborationId: string;
    threadId: string;
    type: MessageType;
    authorType: 'human' | 'agent' | 'service';
    authorId: string;
    replyTo: string | null;
    content: string;
    now: Date;
  }): Promise<PostMessageResult>;

  withdrawMessage(
    collaborationId: string,
    messageId: string,
    now: Date
  ): Promise<MessageRecord | null>;

  listMessages(
    collaborationId: string,
    options: { limit: number; afterSeq?: number }
  ): Promise<MessageRecord[]>;

  createOuterRun(input: CreateOuterRunInput): Promise<CreateOuterRunResult>;

  getOuterRun(runId: string): Promise<OuterRunRecord | null>;
  getOuterRunByRequestKey(
    scope: CollabScope,
    collaborationId: string,
    requestKey: string
  ): Promise<OuterRunRecord | null>;
  getRunContext(runId: string): Promise<CollaborationContextSnapshot | null>;
  readContextItems(collaborationId: string): Promise<CollaborationContextItem[]>;
  getContextProjection(collaborationId: string): Promise<CollaborationContextProjection | null>;
  saveContextProjection(
    projection: CollaborationContextProjection
  ): Promise<{ projection: CollaborationContextProjection; created: boolean }>;
  /** Immutable interaction receipt, emitted atomically with the wait. */
  getApprovalInteraction(runId: string, interactionId: string): Promise<OuterRunWaiting | null>;

  listOuterRuns(options: {
    statuses?: OuterStatus[];
    collaborationId?: string;
    newestFirst?: boolean;
    limit: number;
  }): Promise<OuterRunRecord[]>;

  /**
   * Optimistic write guarded by the stored version: applies the patch only
   * while the version still matches, validating the status transition with
   * the pure domain rules. Returns null when the version moved.
   */
  updateOuterRun(
    runId: string,
    expectedVersion: number,
    patch: OuterPatch,
    now: Date
  ): Promise<OuterRunRecord | null>;

  listEvents(collaborationId: string, afterSeq: number, limit: number): Promise<EventsPage>;

  /**
   * Creates one immutable entry plan revision (P06). The store enforces
   * uniqueness of (collaborationId, requestKey) and (planId, planRevision):
   * a replayed draft returns the original record with created=false.
   */
  createEntryPlan(
    plan: EntryPlanRecord
  ): Promise<{ record: EntryPlanRecord; created: boolean } | null>;
  getEntryPlanByRequestKey(
    collaborationId: string,
    requestKey: string
  ): Promise<EntryPlanRecord | null>;

  /** One exact revision, or the latest revision when planRevision is omitted. */
  getEntryPlan(
    collaborationId: string,
    planId: string,
    planRevision?: number
  ): Promise<EntryPlanRecord | null>;

  /**
   * Serializes with draft creation, checks the current head, creates the run
   * and its context/events, and binds the receipt in ONE transaction. An
   * already accepted historical revision replays its original owner's run.
   * No native execution can start before this operation commits.
   */
  admitEntryPlan(input: AdmitEntryPlanInput): Promise<AdmitEntryPlanResult>;

  /**
   * Appends standalone durable events not tied to an aggregate mutation
   * (P06 manual compaction lifecycle). Each event lands in the same
   * monotonic per-collaboration log the replay reads.
   */
  appendEvents(
    collaborationId: string,
    events: { type: string; payload: Record<string, unknown> }[],
    now: Date
  ): Promise<void>;

  /**
   * Push subscription over the per-collaboration event log: delivers batches
   * of events with seq strictly greater than afterSeq, in order, advancing an
   * internal cursor. The memory store fires from the appending call; the
   * PostgreSQL store polls the log, so subscriptions also observe writes made
   * by other processes. Listener errors end only that subscription. Returns
   * an unsubscribe function.
   */
  subscribeEvents(
    collaborationId: string,
    afterSeq: number,
    listener: (events: CollaborationEventRow[]) => void
  ): () => void;
}

/** Shared transition validation for both store implementations. */
export function assertOuterTransition(from: OuterStatus, to: OuterStatus): void {
  if (from !== to && !canTransitionOuter(from, to))
    throw new Error(`Illegal outer run transition ${from} -> ${to}`);
}

/** Terminal runs reject every further mutation (settled facts). */
export function assertMutableOuter(status: OuterStatus): void {
  if (isTerminalOuter(status)) throw new Error(`Outer run is terminal: ${status}`);
}
