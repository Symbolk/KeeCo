/**
 * P16 batches 6/7: Matter store ports, ported from the legacy Go
 * `orchestration/service` MatterStore / MatterWorkspaceStore /
 * MatterWorkspaceFieldStore / MatterCaptureStore / MatterCollaborationEntryStore
 * interfaces. The legacy interfaces were deliberately optional capabilities
 * detected by type assertion; here they are separate interfaces so a partial
 * store can still serve the surfaces it implements (degradation, never a
 * second authority).
 */
import type {
  CapturedMatter,
  CaptureMatterSource,
  CollaborationMatterBinding,
  Matter,
  MatterActor,
  MatterCollaborationEntry,
  MatterContextRecord,
  MatterEvent,
  MatterMemberRecord,
  MatterMemorySnapshot,
  MatterMemoryView,
  MatterQueryFilter,
  MatterStats,
  MatterSummary,
  MatterWorkspaceFields,
  MatterWorkspaceSnapshot
} from './types.js';
import type {
  MatterEvidenceObservation,
  MatterFact,
  MatterFactApplication,
  MatterImpact,
  MatterRelation
} from './facts.js';

/** Legacy service.MatterStore. */
export interface MatterStore {
  create(
    actor: MatterActor,
    item: Matter,
    owner: MatterMemberRecord,
    event: MatterEvent
  ): Promise<Matter>;
  listAccessible(actor: MatterActor, limit: number): Promise<Matter[]>;
  queryAccessible(actor: MatterActor, filter: MatterQueryFilter): Promise<MatterSummary[]>;
  getAccessibleSummary(actor: MatterActor, matterId: string): Promise<MatterSummary>;
  getAccessible(actor: MatterActor, matterId: string): Promise<Matter>;
  getOwned(actor: MatterActor, matterId: string): Promise<Matter>;
  updateOwned(
    actor: MatterActor,
    item: Matter,
    expectedRowVersion: number,
    event: MatterEvent
  ): Promise<Matter>;
  listMembers(actor: MatterActor, matterId: string): Promise<MatterMemberRecord[]>;
  addMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord>;
  removeMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord>;
  bindCollaboration(
    actor: MatterActor,
    binding: CollaborationMatterBinding,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding>;
  unbindCollaboration(
    actor: MatterActor,
    collaborationId: string,
    matterId: string,
    removedAt: Date,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding>;
  collaborationContext(actor: MatterActor, collaborationId: string): Promise<MatterContextRecord[]>;
}

/** Legacy service.MatterWorkspaceStore (GoalStatuses arrives with the Goal
 * authority batch; see docs/verification/P16.md). */
export interface MatterWorkspaceStore {
  readMemory(actor: MatterActor, matterId: string): Promise<MatterMemoryView>;
  saveMemory(
    actor: MatterActor,
    memory: MatterMemorySnapshot,
    expected: number,
    event: MatterEvent
  ): Promise<MatterMemoryView>;
  complete(
    actor: MatterActor,
    matterId: string,
    expected: number,
    event: MatterEvent
  ): Promise<Matter>;
  events(
    actor: MatterActor,
    matterId: string,
    after: number,
    limit: number
  ): Promise<MatterEvent[]>;
}

/** Legacy service.MatterWorkspaceFieldStore. */
export interface MatterWorkspaceFieldStore {
  readWorkspace(actor: MatterActor, matterId: string): Promise<MatterWorkspaceSnapshot>;
  updateWorkspace(
    actor: MatterActor,
    matterId: string,
    expectedRowVersion: number,
    fields: MatterWorkspaceFields,
    event: MatterEvent
  ): Promise<{ fields: MatterWorkspaceFields; rowVersion: number }>;
  matterStats(actor: MatterActor): Promise<MatterStats>;
}

/**
 * Legacy service.MatterCaptureStore. The callback runs the composed capture
 * commands against a transaction-bound store and its result is persisted as
 * the idempotent replay body.
 */
export interface MatterCaptureStore {
  capture(
    actor: MatterActor,
    key: string,
    digest: string,
    collaborationId: string,
    sourceRunId: string,
    sourceMatter: CaptureMatterSource | null,
    create: (tx: MatterStore & MatterWorkspaceStore) => Promise<CapturedMatter>
  ): Promise<CapturedMatter>;
}

/**
 * Transaction handle for the Matter collaboration entry: the composed command
 * runs against the matter store bound to one transaction, plus the additive
 * collaboration row insert (legacy CollaborationService.Create executed inside
 * the same transaction).
 */
export interface MatterEntryTransaction extends MatterStore, MatterWorkspaceStore {
  insertEntryCollaboration(input: {
    id: string;
    tenantId: string;
    workspaceId: string;
    kind: string;
    purpose: string;
    title: string;
    ownerId: string;
    now: Date;
  }): Promise<void>;
}

/** Legacy service.MatterCollaborationEntryStore. */
export interface MatterCollaborationEntryStore {
  openMatterCollaboration(
    actor: MatterActor,
    matterId: string,
    create: (tx: MatterEntryTransaction, matter: Matter) => Promise<string>
  ): Promise<MatterCollaborationEntry>;
}

// ---------------------------------------------------------------------------
// Batch 6/7b ports: facts + evidence (legacy service/matter_state.go,
// matter_evidence.go, matter_evidence_observation.go).
// ---------------------------------------------------------------------------

/**
 * Legacy service.MatterFactStore. ApplyMatterFacts must load, fold and persist
 * inside one transaction with a row lock on the matter, so concurrent
 * confirms, duplicate requests and late older events serialize on the
 * database.
 */
export interface MatterFactStore {
  loadMatterFacts(actor: MatterActor, matterId: string): Promise<MatterFact[]>;
  applyMatterFacts(
    actor: MatterActor,
    matterId: string,
    apply: (current: MatterFact[]) => MatterFactApplication
  ): Promise<MatterFact[]>;
}

/**
 * Legacy service.MatterEvidenceStore: locks the bounded visible dependency
 * graph in stable order and commits all applications plus the source receipt
 * atomically. Replays must not call apply again.
 */
export interface MatterEvidenceStore {
  applyMatterEvidence(
    actor: MatterActor,
    matterId: string,
    observation: MatterEvidenceObservation,
    apply: (
      matterId: string,
      current: MatterFact[],
      impact: MatterImpact | null
    ) => MatterFactApplication
  ): Promise<MatterFact[]>;
}

/** Legacy postgres ListAccessibleMatterRelations (read side for evidence). */
export interface MatterRelationReader {
  listAccessibleMatterRelations(actor: MatterActor, matterId: string): Promise<MatterRelation[]>;
}

// NOTE: the legacy matterEvidenceStore.EvidenceSnapshot (matter + memory +
// goal bindings + acceptance event) is deferred to batch 6/7c, when the goal
// binding record type lands; it has no REST route in either system.
