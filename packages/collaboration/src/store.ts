import type {
  AddParticipantInput,
  CollaborationEventRow,
  CollaborationKind,
  CollaborationPurpose,
  CollaborationRecord,
  MessageRecord,
  MessageType,
  OuterBranch,
  OuterFailureCode,
  OuterRunPrincipal,
  OuterRunRecord,
  OuterStatus,
  ParticipantRecord
} from './domain.js';
import { canTransitionOuter, isTerminalOuter } from './domain.js';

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
  now: Date;
};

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
  waiting?: { question: string; askedAt: string; kind?: 'input' | 'approval' } | null;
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

export interface CollaborationStore {
  createCollaboration(input: CreateCollaborationInput): Promise<CollaborationRecord>;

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
    options: { limit: number; afterCreatedAt?: Date; afterId?: string }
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

  createOuterRun(input: {
    runId: string;
    collaborationId: string;
    scope: CollabScope;
    requestKey: string;
    requestDigest: string;
    maxAttempts: number;
    prompt: string;
    /** Submitting principal persisted with the run (E01); null in trusted-local profile. */
    principal?: OuterRunPrincipal | null;
    /** Parallel branch skeleton for multi-agent submissions; null = single. */
    branches?: OuterBranch[] | null;
    now: Date;
  }): Promise<
    | { outcome: 'created'; run: OuterRunRecord }
    | { outcome: 'duplicate'; run: OuterRunRecord }
    | { outcome: 'conflict'; run: OuterRunRecord }
  >;

  getOuterRun(runId: string): Promise<OuterRunRecord | null>;

  listOuterRuns(options: { statuses?: OuterStatus[]; limit: number }): Promise<OuterRunRecord[]>;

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
