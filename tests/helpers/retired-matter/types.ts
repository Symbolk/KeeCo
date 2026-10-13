/**
 * P16 batches 6/7: Matter (协作事项) domain types, ported from the legacy Go
 * `orchestration/domain/matter.go`, `matter_state.go` (validators only) and
 * `matter_workspace.go`, plus the service-layer request/view types from
 * `orchestration/service/matter*.go`.
 *
 * A Matter is the stable identity and accountability boundary for one business
 * matter. It deliberately contains no CollaborationID/PlanID/RunID: those
 * relationships remain optional, typed records projected separately. Workspace
 * fields are additive human-facing metadata and never become an execution
 * authority.
 */

export class MatterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'MatterError';
    this.code = code;
  }
}

export const MATTER_INVALID = 'matter_invalid';
export const MATTER_CONFLICT = 'matter_conflict';
export const MATTER_UNAVAILABLE = 'matter_unavailable';

export function matterInvalid(message = 'Invalid Matter request.'): MatterError {
  return new MatterError(MATTER_INVALID, message);
}

export function matterConflict(
  message = 'Matter changed or the relation already exists.'
): MatterError {
  return new MatterError(MATTER_CONFLICT, message);
}

export function matterUnavailable(message = 'Matter service is unavailable.'): MatterError {
  return new MatterError(MATTER_UNAVAILABLE, message);
}

const IDENTITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,255}$/;

/** Legacy domain.validIdentity. */
export function validIdentity(value: string): boolean {
  return value === value.trim() && IDENTITY_PATTERN.test(value);
}

/** Legacy domain.validTrimmedText; rune count == code-point count. */
export function validTrimmedText(
  value: string,
  maximumRunes: number,
  allowEmpty: boolean
): boolean {
  if (value !== value.trim() || Array.from(value).length > maximumRunes) return false;
  return allowEmpty || value !== '';
}

export const MAX_MATTER_TITLE_RUNES = 160;
export const MAX_MATTER_DESCRIPTION_RUNES = 4096;
export const MAX_MATTER_REFERENCES = 64;
export const MAX_MATTER_MEMORY_RUNES = 16384;

export type BusinessPrincipalType = 'human' | 'agent' | 'workflow' | 'service';

export interface BusinessPrincipal {
  type: BusinessPrincipalType;
  id: string;
}

export function businessPrincipalValid(principal: BusinessPrincipal): boolean {
  return (
    ['human', 'agent', 'workflow', 'service'].includes(principal.type) &&
    validIdentity(principal.id)
  );
}

export type MatterState = 'draft' | 'active' | 'blocked' | 'completed' | 'cancelled';

export function matterStateValid(state: MatterState): boolean {
  return ['draft', 'active', 'blocked', 'completed', 'cancelled'].includes(state);
}

/** Legacy domain.Matter. */
export interface Matter {
  id: string;
  tenantId: string;
  kind: string;
  title: string;
  description: string;
  factRevision: number;
  accountableOwner: BusinessPrincipal;
  businessObjectRefs: string[];
  policyRefs: string[];
  closurePolicyRef: string;
  state: MatterState;
  createdAt: Date;
  updatedAt: Date;
  rowVersion: number;
}

function validUniqueIdentityRefs(refs: string[], maximum: number): boolean {
  if (refs.length > maximum) return false;
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!validIdentity(ref)) return false;
    const key = ref.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

/** Legacy domain.ValidateMatter. */
export function validateMatter(item: Matter): boolean {
  return (
    validIdentity(item.id) &&
    validIdentity(item.tenantId) &&
    validIdentity(item.kind) &&
    validIdentity(item.closurePolicyRef) &&
    validTrimmedText(item.title, MAX_MATTER_TITLE_RUNES, false) &&
    validTrimmedText(item.description, MAX_MATTER_DESCRIPTION_RUNES, true) &&
    item.factRevision >= 1 &&
    businessPrincipalValid(item.accountableOwner) &&
    item.accountableOwner.type === 'human' &&
    matterStateValid(item.state) &&
    !Number.isNaN(item.createdAt.getTime()) &&
    !Number.isNaN(item.updatedAt.getTime()) &&
    item.updatedAt.getTime() >= item.createdAt.getTime() &&
    item.rowVersion >= 1 &&
    validUniqueIdentityRefs(item.businessObjectRefs, MAX_MATTER_REFERENCES) &&
    validUniqueIdentityRefs(item.policyRefs, MAX_MATTER_REFERENCES)
  );
}

/**
 * Legacy domain.MatterStateTransitionAllowed: terminal states are protected
 * and completion stays behind the business completion gate; the generic facts
 * command may move a Matter through triage or cancel it, never complete it.
 */
export function matterStateTransitionAllowed(from: MatterState, to: MatterState): boolean {
  if (!matterStateValid(from) || !matterStateValid(to) || to === 'completed') return false;
  if ((from as MatterState) === to) return from !== 'completed' && from !== 'cancelled';
  switch (from) {
    case 'draft':
      return to === 'active' || to === 'cancelled';
    case 'active':
      return to === 'blocked' || to === 'cancelled';
    case 'blocked':
      return to === 'active' || to === 'cancelled';
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Workspace projection (legacy domain/matter_workspace.go): additive,
// human-facing classification metadata read alongside the stable aggregate.
// ---------------------------------------------------------------------------

export type MatterPriority = 'low' | 'normal' | 'high' | 'urgent';

export function matterPriorityValid(priority: MatterPriority): boolean {
  return ['low', 'normal', 'high', 'urgent'].includes(priority);
}

export type MatterStageState = 'pending' | 'active' | 'completed';

export interface MatterStage {
  key: string;
  label: string;
  state: MatterStageState;
}

export const MAX_MATTER_TAGS = 16;
export const MAX_MATTER_TAG_RUNES = 64;
export const MAX_MATTER_STAGES = 32;
export const MAX_MATTER_STAGE_LABEL = 64;

/** Legacy domain.MatterWorkspaceFields. */
export interface MatterWorkspaceFields {
  priority: MatterPriority;
  external: boolean;
  tags: string[];
  dueAt: Date | null;
  stages: MatterStage[];
  stageKey: string;
}

/** Legacy domain.DefaultMatterWorkspaceFields. */
export function defaultMatterWorkspaceFields(): MatterWorkspaceFields {
  return { priority: 'normal', external: false, tags: [], dueAt: null, stages: [], stageKey: '' };
}

/** Legacy MatterWorkspaceFields.Valid. */
export function matterWorkspaceFieldsValid(fields: MatterWorkspaceFields): boolean {
  const priority = fields.priority === ('' as MatterPriority) ? 'normal' : fields.priority;
  if (
    !matterPriorityValid(priority) ||
    fields.tags.length > MAX_MATTER_TAGS ||
    fields.stages.length > MAX_MATTER_STAGES ||
    fields.stageKey.length > 64 ||
    (fields.dueAt !== null && Number.isNaN(fields.dueAt.getTime()))
  ) {
    return false;
  }
  const seenTags = new Set<string>();
  for (const tag of fields.tags) {
    if (!validTrimmedText(tag, MAX_MATTER_TAG_RUNES, false)) return false;
    const key = tag.toLowerCase();
    if (seenTags.has(key)) return false;
    seenTags.add(key);
  }
  const seenStages = new Set<string>();
  let activeStages = 0;
  let completedSeen = false;
  for (const stage of fields.stages) {
    if (
      !validIdentity(stage.key) ||
      !validTrimmedText(stage.label, MAX_MATTER_STAGE_LABEL, false) ||
      !['pending', 'active', 'completed'].includes(stage.state)
    ) {
      return false;
    }
    if (seenStages.has(stage.key)) return false;
    seenStages.add(stage.key);
    if (stage.state === 'active') activeStages += 1;
    if (stage.state === 'completed') completedSeen = true;
    // A pending milestone after a completed one would make the ladder
    // non-monotonic; the projection rejects it instead of rendering a ladder
    // that reads backwards.
    if (stage.state === 'pending' && completedSeen) return false;
  }
  if (activeStages > 1) return false;
  if (fields.stageKey !== '' && !seenStages.has(fields.stageKey)) return false;
  return true;
}

/** Legacy MatterWorkspaceFields.CurrentStage. */
export function currentMatterStage(fields: MatterWorkspaceFields): MatterStage | null {
  if (fields.stageKey !== '') {
    const pinned = fields.stages.find((stage) => stage.key === fields.stageKey);
    if (pinned) return pinned;
  }
  const active = fields.stages.find((stage) => stage.state === 'active');
  if (active) return active;
  let lastCompleted: MatterStage | null = null;
  for (const stage of fields.stages) {
    if (stage.state === 'completed') {
      lastCompleted = stage;
      continue;
    }
    break;
  }
  return lastCompleted;
}

// ---------------------------------------------------------------------------
// Members, events, memory (legacy service/matter.go + matter_workspace.go)
// ---------------------------------------------------------------------------

export type MatterMemberRole = 'owner' | 'contributor' | 'reviewer' | 'observer';

export function matterMemberRoleValid(role: MatterMemberRole): boolean {
  return ['owner', 'contributor', 'reviewer', 'observer'].includes(role);
}

/** Legacy service.MatterMemberRecord. */
export interface MatterMemberRecord {
  matterId: string;
  principal: BusinessPrincipal;
  role: MatterMemberRole;
  status: string;
  addedBy: BusinessPrincipal;
  joinedAt: Date;
  leftAt: Date | null;
  rowVersion: number;
}

/** Legacy service.MatterEvent. */
export interface MatterEvent {
  id: string;
  matterId: string;
  type: string;
  sequence: number;
  actor: BusinessPrincipal;
  /** Legacy json.RawMessage: the payload is kept as raw JSON text. */
  payload: string;
  createdAt: Date;
}

/** Legacy domain.CollaborationMatterBinding. */
export interface CollaborationMatterBinding {
  id: string;
  tenantId: string;
  collaborationId: string;
  matterId: string;
  createdBy: BusinessPrincipal;
  createdAt: Date;
}

/** Legacy domain.ValidateCollaborationMatterBinding. */
export function validateCollaborationMatterBinding(binding: CollaborationMatterBinding): boolean {
  return (
    validIdentity(binding.id) &&
    validIdentity(binding.tenantId) &&
    validIdentity(binding.collaborationId) &&
    validIdentity(binding.matterId) &&
    businessPrincipalValid(binding.createdBy) &&
    !Number.isNaN(binding.createdAt.getTime())
  );
}

/** Legacy service.MatterMemorySnapshot. */
export interface MatterMemorySnapshot {
  matterId: string;
  text: string;
  revision: number;
  updatedBy: string;
  updatedAt: Date;
}

/** Legacy service.MatterMemoryView. */
export interface MatterMemoryView {
  memory: MatterMemorySnapshot;
  canEdit: boolean;
}

/** Legacy service.MatterProgressEntry. */
export interface MatterProgressEntry {
  type: string;
  actorName: string;
  summary: string;
  at: Date;
}

/** Legacy service.MatterMemberBrief. */
export interface MatterMemberBrief {
  id: string;
  displayName: string;
  role: string;
}

/** Legacy service.MatterAggregates: display-only counts, recomputed per read. */
export interface MatterAggregates {
  discussionCount: number;
  openTodoCount: number;
  pendingDecisionCount: number;
  memberCount: number;
  members: MatterMemberBrief[];
  latestProgress: MatterProgressEntry | null;
}

/** Legacy service.MatterStats: board totals over every Matter the reader
 * belongs to, not only the current page. */
export interface MatterStats {
  needsAction: number;
  inProgress: number;
  waiting: number;
  completedRecent: number;
}

/** Legacy service.MatterSummary: display-only identity data. */
export interface MatterSummary {
  matter: Matter;
  ownerDisplayName: string;
  workspace: MatterWorkspaceFields;
  aggregates: MatterAggregates;
}

// ---------------------------------------------------------------------------
// Query / cursor (legacy service/matter_query.go)
// ---------------------------------------------------------------------------

export interface MatterListRequest {
  limit: number;
  relationship: string;
  state: MatterState | '';
  keyword: string;
  cursor: string;
}

export interface MatterListPage {
  items: MatterSummary[];
  nextCursor: string;
}

export interface MatterQueryFilter {
  limit: number;
  relationship: string;
  state: MatterState | '';
  keyword: string;
  after: MatterQueryPosition | null;
}

export interface MatterQueryPosition {
  updatedAt: Date;
  id: string;
}

// ---------------------------------------------------------------------------
// Collaboration context (legacy service/matter.go)
// ---------------------------------------------------------------------------

export type MatterPurposeReadiness = 'exploratory' | 'needs_goal' | 'ready' | 'not_applicable';

export type CollaborationMatterContextMode = 'free' | 'matter_selected' | 'multiple_matters';

/** Legacy service.MatterContextRecord (store row). */
export interface MatterContextRecord {
  matter: Matter;
  binding: CollaborationMatterBinding;
  activeGoalBindings: number;
  /** Display-only; never becomes a versioned Matter fact. */
  ownerDisplayName: string;
  workspace: MatterWorkspaceFields;
  aggregates: MatterAggregates;
}

/** Legacy service.MatterContextItem. */
export interface MatterContextItem {
  matter: Matter;
  binding: CollaborationMatterBinding;
  purposeReadiness: MatterPurposeReadiness;
  ownerDisplayName: string;
  workspace: MatterWorkspaceFields;
  aggregates: MatterAggregates;
}

/** Legacy service.CollaborationMatterContext. */
export interface CollaborationMatterContext {
  collaborationId: string;
  mode: CollaborationMatterContextMode;
  matters: MatterContextItem[];
}

/** Legacy service.matterPurposeReadiness. */
export function matterPurposeReadiness(
  item: Matter,
  activeGoalBindings: number
): MatterPurposeReadiness {
  if (item.state === 'completed' || item.state === 'cancelled') return 'not_applicable';
  if (activeGoalBindings > 0) return 'ready';
  if (item.state === 'draft') return 'exploratory';
  return 'needs_goal';
}

// ---------------------------------------------------------------------------
// Capture (legacy service/matter_capture.go)
// ---------------------------------------------------------------------------

/** Legacy service.CaptureMatterSource. */
export interface CaptureMatterSource {
  matterId: string;
  rowVersion: number;
  factRevision: number;
}

/** Legacy service.GoalCheckpointRef. */
export interface GoalCheckpointRef {
  goalId: string;
  runId: string;
  checkpointVersion: number;
}

/** Legacy service.CaptureMatterRequest (actor carried separately). */
export interface CaptureMatterCommand {
  requestKey: string;
  collaborationId: string;
  sourceRunId: string;
  sourceMatter: CaptureMatterSource | null;
  title: string;
  description: string;
  memory: string;
  goal: GoalCheckpointRef | null;
}

/** Legacy service.CapturedMatter. */
export interface CapturedMatter {
  matter: Matter;
  /** pending, linked, or evidence (a completed source). */
  goalOutcome: string;
}

// ---------------------------------------------------------------------------
// Matter collaboration entry (legacy service/matter_collaboration_entry.go)
// ---------------------------------------------------------------------------

/** Legacy service.MatterCollaborationEntry: prepares a conversation without
 * admitting a Run. */
export interface MatterCollaborationEntry {
  matter: Matter;
  collaborationId: string;
  created: boolean;
}

// ---------------------------------------------------------------------------
// Requests (legacy service/matter.go + matter_workspace.go)
// ---------------------------------------------------------------------------

export interface MatterActor {
  tenantId: string;
  userId: string;
}

export interface CreateMatterRequest {
  kind: string;
  title: string;
  description: string;
  businessObjectRefs: string[];
  policyRefs: string[];
  closurePolicyRef: string;
  state: MatterState | '';
}

export interface UpdateMatterRequest {
  matterId: string;
  expectedRowVersion: number;
  kind?: string;
  title?: string;
  description?: string;
  businessObjectRefs?: string[];
  policyRefs?: string[];
  closurePolicyRef?: string;
  state?: MatterState;
}

export interface UpdateMatterMemoryRequest {
  matterId: string;
  text: string;
  expectedRevision: number;
}

export interface CompleteMatterRequest {
  matterId: string;
  expectedRowVersion: number;
  summary: string;
  evidenceRefs: string[];
}

export interface MatterWorkspaceUpdateRequest {
  matterId: string;
  expectedRowVersion: number;
  priority?: MatterPriority;
  external?: boolean;
  tags?: string[];
  dueAt?: Date;
  clearDueAt?: boolean;
  stages?: MatterStage[];
  stageKey?: string;
}

/** Legacy service.MatterWorkspaceSnapshot. */
export interface MatterWorkspaceSnapshot {
  fields: MatterWorkspaceFields;
  rowVersion: number;
  state: MatterState;
}
