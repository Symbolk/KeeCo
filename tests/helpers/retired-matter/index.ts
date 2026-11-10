/**
 * @keeco/matter — P16 batches 6/7: the Matter (协作事项) domain, ported
 * from the legacy Go orchestration matter module. Batch 6/7a covers the core
 * aggregate, members, memory, events, stats, workspace projection, capture
 * and the collaboration entry; facts/evidence (6/7b), relations and goal
 * bindings (6/7c), and message assignments/reentry/event waits (6/7d) follow.
 */
export * from './types.js';
export {
  MATTER_IMPACT_MAX_DEPTH,
  MATTER_IMPACT_MAX_NODES,
  applyMatterFactEvent,
  effectiveMatterFacts,
  matterFactKindValid,
  matterFactValidityValid,
  matterRelationKindValid,
  nextMatterFactRevision,
  propagateMatterImpact,
  validateMatterFact,
  validateMatterRelation,
  type MatterEvidenceObservation,
  type MatterFact,
  type MatterFactApplication,
  type MatterFactEventFold,
  type MatterFactEventType,
  type MatterFactKind,
  type MatterFactValidity,
  type MatterImpact,
  type MatterImpactReason,
  type MatterRelation,
  type MatterRelationKind,
  type ObserveMatterEvidenceCommand,
  type RecordMatterFactCommand
} from './facts.js';
export {
  DEFAULT_MATTER_CLOSURE_POLICY,
  DEFAULT_MATTER_KIND,
  MatterService,
  normalizedMatterRefs,
  type MatterClock,
  type MatterIdGenerator,
  type MatterServiceOptions
} from './service.js';
export type {
  MatterCaptureStore,
  MatterCollaborationEntryStore,
  MatterEntryTransaction,
  MatterEvidenceStore,
  MatterFactStore,
  MatterRelationReader,
  MatterStore,
  MatterWorkspaceFieldStore,
  MatterWorkspaceStore
} from './store.js';
export {
  COLLABORATION_MATTER_BOUND_EVENT,
  COLLABORATION_MATTER_UNBOUND_EVENT,
  COLLABORATION_MATTERS_CHANGED_EVENT,
  PgMatterStore
} from './pg.js';
