import type { ListResponse, PlatformJsonValue } from './common';
import type { CollaborationPurpose } from './execution';

export type CollaborationPrincipalType = 'human' | 'agent' | 'service';

export interface CollaborationPrincipalView {
  type: CollaborationPrincipalType;
  id: string;
}

export type BusinessPrincipalType = 'human' | 'agent' | 'workflow' | 'service';

export interface BusinessPrincipalView {
  type: BusinessPrincipalType;
  id: string;
}

export type MatterState = 'draft' | 'active' | 'blocked' | 'completed' | 'cancelled';

export interface MatterListParams {
  limit?: number;
  relationship?: 'all' | 'owned' | 'participating';
  state?: MatterState;
  keyword?: string;
  cursor?: string;
}

export interface MatterListResponse extends ListResponse<MatterView> {
  nextCursor?: string;
}

/** The caller's per-matter reading watermark; forward-only. */
export interface MatterReentryCursorView {
  /** @deprecated Historical value; use the matter-wide event sequence. */
  seenFactRevision: number;
  seenEventSequence: number;
  latestEventSequence: number;
  requiresReadRefresh: boolean;
  seenAt?: string;
}

/** One block of the re-entry projection. */
export interface MatterReentrySectionView {
  kind: 'changed' | 'still_effective' | 'pending_decisions' | 'artifacts';
  entries: Array<{
    summary: string;
    sourceRef: string;
    at: string;
    validity: string;
    eventId?: string;
    eventSequence?: number;
  }>;
}

/** One typed, sourced edge between two matters. */
export interface MatterRelationView {
  relationId: string;
  fromMatterId: string;
  toMatterId: string;
  kind: 'dependency' | 'reference' | 'blocker';
  sourceRef: string;
  version: number;
  createdAt: string;
  created: boolean;
}

/** One node reached by bounded impact propagation, with per-hop reasons. */
export interface MatterImpactView {
  matterId: string;
  depth: number;
  reasons: Array<{
    relationId: string;
    kind: 'dependency' | 'reference' | 'blocker';
    fromMatterId: string;
    toMatterId: string;
    affectedKey: string;
  }>;
}

/** One sourced, versioned statement about a matter with its validity lifecycle. */
export interface MatterFactView {
  factId: string;
  matterId: string;
  kind: 'date' | 'text' | 'number' | 'decision' | 'constraint' | 'todo';
  key: string;
  value?: PlatformJsonValue;
  summary: string;
  sourceRef: string;
  occurredAt: string;
  recordedAt: string;
  revision: number;
  validity:
    'candidate' | 'effective' | 'pending_verification' | 'superseded' | 'revoked' | 'expired';
  supersedes?: string;
  recordedById: string;
}

/** Current, sourced relation between one chat message and one matter. */
export interface MatterMessageAssignmentView {
  assignmentId: string;
  collaborationId: string;
  messageId: string;
  matterId: string;
  matterTitle: string;
  matterState: string;
  source: 'explicit' | 'suggested';
  confidence: number;
  assignedById: string;
  createdAt: string;
}

export interface MatterView {
  matterId: string;
  kind: string;
  title: string;
  description: string;
  factRevision: number;
  accountableOwner: BusinessPrincipalView;
  ownerDisplayName?: string;
  businessObjectRefs: string[];
  policyRefs: string[];
  closurePolicyRef: string;
  state: MatterState;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  /** Additive workspace classification. Present on list and detail reads; absent on create/capture echoes. */
  workspace?: MatterWorkspaceView;
  /** Display-only counts. Present on list and detail reads. */
  aggregates?: MatterAggregatesView;
}

export type MatterPriority = 'low' | 'normal' | 'high' | 'urgent';

export type MatterStageState = 'pending' | 'active' | 'completed';

export interface MatterStageView {
  key: string;
  label: string;
  state: MatterStageState;
}

export interface MatterWorkspaceView {
  priority: MatterPriority;
  external: boolean;
  tags: string[];
  dueAt: string | null;
  stages: MatterStageView[];
  stageKey: string;
}

export interface MatterProgressView {
  type: string;
  actorName: string;
  summary?: string;
  at: string;
}

export interface MatterMemberBriefView {
  id: string;
  displayName: string;
  role: string;
}

export interface MatterAggregatesView {
  discussionCount: number;
  openTodoCount: number;
  pendingDecisionCount: number;
  memberCount: number;
  members: MatterMemberBriefView[];
  latestProgress?: MatterProgressView;
}

export interface MatterStatsView {
  needsAction: number;
  inProgress: number;
  waiting: number;
  completedRecent: number;
}

export interface UpdateMatterWorkspaceRequest {
  matterId: string;
  expectedRowVersion?: number;
  priority?: MatterPriority;
  external?: boolean;
  tags?: string[];
  dueAt?: string;
  clearDueAt?: boolean;
  stages?: MatterStageView[];
  stageKey?: string;
}

export interface MatterWorkspaceUpdateResponse {
  matterId: string;
  rowVersion: number;
  workspace: MatterWorkspaceView;
}

export interface MatterDocumentView {
  documentId: string;
  version: number;
  digest: string;
  format: 'docx' | 'pptx' | 'xlsx' | 'pdf';
  name: string;
  sourceRunId?: string;
  collaborationId?: string;
  activityId?: string;
  recordedAt?: string;
  reason?: 'version_unavailable' | 'digest_mismatch';
}

export interface MatterDocumentsResponse {
  data: MatterDocumentView[];
  unavailable: MatterDocumentView[];
}

export interface CaptureMatterRequest {
  requestKey: string;
  collaborationId: string;
  sourceRunId?: string;
  sourceMatter?: { matterId: string; rowVersion: number; factRevision: number };
  title: string;
  description?: string;
  memory?: string;
  goal?: { goalId: string; runId: string; checkpointVersion: number };
}

export interface CapturedMatter {
  matter: MatterView;
  goalOutcome: 'pending' | 'linked' | 'evidence';
}

export interface CreateMatterRequest {
  kind?: string;
  title: string;
  description?: string;
  businessObjectRefs?: string[];
  policyRefs?: string[];
  closurePolicyRef?: string;
  state?: 'draft' | 'active';
}

export interface UpdateMatterRequest {
  matterId: string;
  expectedRowVersion?: number;
  kind?: string;
  title?: string;
  description?: string;
  businessObjectRefs?: string[];
  policyRefs?: string[];
  closurePolicyRef?: string;
  state?: Exclude<MatterState, 'completed'>;
}

export interface MatterMemberView {
  matterId: string;
  principal: BusinessPrincipalView;
  role: 'owner' | 'contributor' | 'reviewer' | 'observer';
  status: 'active' | 'removed';
  addedBy: BusinessPrincipalView;
  joinedAt: string;
  leftAt?: string | null;
  rowVersion: number;
}

export interface MatterMemoryView {
  matterId: string;
  text: string;
  revision: number;
  updatedBy: string;
  updatedAt: string;
  canEdit: boolean;
}

export interface UpdateMatterMemoryRequest {
  matterId: string;
  text: string;
  expectedRevision: number;
}

export interface CompleteMatterRequest {
  matterId: string;
  expectedRowVersion?: number;
  summary: string;
  evidenceRefs?: string[];
}

export interface MatterEventView {
  eventId: string;
  matterId: string;
  type: string;
  sequence: number;
  actor: BusinessPrincipalView;
  payload: MatterEventPayload;
  occurredAt: string;
}

export interface MatterEventPayload {
  summary?: string;
  evidenceRefs?: string[];
  revision?: number;
  rowVersion?: number;
  [key: string]: unknown;
}

export interface CollaborationMatterBindingView {
  bindingId: string;
  collaborationId: string;
  matterId: string;
  createdBy: BusinessPrincipalView;
  createdAt: string;
}

export type MatterPurposeReadiness = 'exploratory' | 'needs_goal' | 'ready' | 'not_applicable';

export interface CollaborationMatterContextItem {
  matter: MatterView;
  binding: CollaborationMatterBindingView;
  purposeReadiness: MatterPurposeReadiness;
}

export interface CollaborationMatterContextView {
  collaborationId: string;
  mode: 'free' | 'matter_selected' | 'multiple_matters';
  matters: CollaborationMatterContextItem[];
}

export type MatterGoalBindingRole = 'primary' | 'required' | 'supporting' | 'observational';

export type MatterGoalBindingState =
  'proposed' | 'active' | 'fulfilled' | 'waived' | 'superseded' | 'cancelled';

export interface GoalRevisionRefView {
  id: string;
  goalId: string;
  revision: number;
  digest: string;
}

export interface MatterGoalBindingRevisionView {
  bindingRevisionId: string;
  revision: number;
  goalRevision: GoalRevisionRefView;
  role: MatterGoalBindingRole;
  contributionOwner: BusinessPrincipalView;
  contributionCriteria: string[];
  state: MatterGoalBindingState;
  supersedesRevisionId: string;
  effectiveFrom: string;
  effectiveUntil?: string | null;
  digest: string;
  createdBy: BusinessPrincipalView;
  createdAt: string;
}

export interface MatterGoalBindingView {
  bindingId: string;
  matterId: string;
  goalId: string;
  currentRevisionId: string;
  createdAt: string;
  revision: MatterGoalBindingRevisionView;
  source: {
    runId: string;
    checkpointVersion: number;
    sourceRunVersion: number;
    state: 'active' | 'waiting_user' | 'paused' | 'blocked' | 'completed' | 'cancelled';
  };
  progress?: {
    state: 'active' | 'waiting_user' | 'paused' | 'blocked' | 'completed' | 'cancelled';
    canContinue: boolean;
    checkpointVersion: number;
    goalRevision: number;
    contractDigest: string;
    collaborationId?: string;
  };
}

export interface MatterRunGoalBindingRef {
  bindingId: string;
  revisionId: string;
  revision: number;
  digest: string;
}

export interface MatterRunContextRequest {
  matterId: string;
  referenceOnly?: boolean;
  matterFactRevision?: number;
  matterRowVersion?: number;
  goalBindingRevisions?: MatterRunGoalBindingRef[];
}

export interface MatterCollaborationEntryView {
  collaborationId: string;
  matter: MatterView;
  created: boolean;
}

export interface BindMatterGoalRequest {
  matterId: string;
  goalId: string;
  goalRunId: string;
  goalCheckpointVersion: number;
  role?: MatterGoalBindingRole;
  contributionCriteria?: string[];
}

export interface ReviseMatterGoalBindingRequest extends BindMatterGoalRequest {
  bindingId: string;
  expectedRevision: number;
}

export interface CancelMatterGoalBindingRequest {
  matterId: string;
  bindingId: string;
  expectedRevision: number;
}

export interface CollaborationView {
  collaborationId: string;
  kind: 'personal' | 'group' | 'task';
  name: string;
  status: 'active' | 'archived';
  purpose: CollaborationPurpose;
  createdBy: CollaborationPrincipalView;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CollaboratorView {
  collaborationId: string;
  principal: CollaborationPrincipalView;
  displayName: string;
  role: 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer';
  scope: 'collaboration' | 'plan' | 'task';
  scopeId: string;
  status: 'active' | 'invited' | 'completed' | 'removed';
  addedBy: CollaborationPrincipalView;
  reason: string;
  joinedAt: string;
  leftAt?: string;
}

export interface CollaborationThreadView {
  threadId: string;
  collaborationId: string;
  type: 'main' | 'topic' | 'task';
  title: string;
  status: 'active' | 'resolved' | 'archived';
  createdBy: CollaborationPrincipalView;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CollaborationMessageView {
  messageId: string;
  collaborationId: string;
  threadId: string;
  sequence: number;
  author: CollaborationPrincipalView;
  type:
    'text' | 'proposal' | 'decision' | 'question' | 'task_update' | 'artifact' | 'system_notice';
  content: string;
  replyToMessageId: string;
  createdAt: string;
  withdrawnAt?: string;
}

export interface CollaborationEventView {
  eventId: string;
  collaborationId: string;
  sequence: number;
  type: string;
  actor: CollaborationPrincipalView;
  payload: CollaborationEventPayload;
  occurredAt: string;
}

export interface CollaborationEventPayload {
  [key: string]: unknown;
}
