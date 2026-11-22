import type { AssetDisplayMetadata } from '@keeco/shared/assetLocalization';
import type {
  DependencyRequirement,
  EvaluationPolicy,
  ExecutionRequirements,
  NamedSchema,
  ObservabilityPolicy,
  WorkflowLimits,
  WorkflowMetadata,
  WorkflowSpec
} from '@keeco/contracts/graph-definition';
import type { AuthorizationGroup } from '@keeco/shared/api/types/agentLifecycle';

/** Canvas workflow authoring API — independent of agents. */

export interface WorkflowApprover {
  id: string;
  email: string;
  displayName: string;
  status: 'active';
}

export interface WorkflowGraphKindCount {
  kind: string;
  count: number;
}

export interface WorkflowGraphSummary {
  nodeCount: number;
  kinds: WorkflowGraphKindCount[];
}

export interface WorkflowUsageSummary {
  total: number;
  failed: number;
  active: number;
}

export type WorkflowAuthorizationMode = 'observe' | 'enforce';

export interface WorkflowAuthorizationModeStatus {
  mode: WorkflowAuthorizationMode;
  scope: 'platform_runtime';
  persistent: boolean;
}

export interface Workflow extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  version: number;
  createdBy?: string;
  updatedBy?: string;
  updatedAt?: string;
  graph?: WorkflowGraphSummary;
  releaseStatus?: 'not_released' | 'stable' | 'beta' | 'canary' | 'revoked';
  latestRelease?: { id: string; channel: string; createdAt: string; releaseNotes: string } | null;
  installable?: boolean;
  attention?: 'empty' | 'issues' | 'blocked' | 'ready';
  issueCount?: number;
  usage?: WorkflowUsageSummary;
}

export interface WorkflowDraft {
  modelCatalogIdsByRevision?: Record<string, string>;
  id: string;
  workflowId: string;
  spec: WorkflowSpec;
  digest: string;
  version: number;
}

export interface WorkflowEditorDocument {
  id: string;
  workflowId: string;
  draftId: string;
  document: {
    nodeViews: Array<{ nodeId: string; x: number; y: number; width: number; height: number }>;
    viewport: { x: number; y: number; zoom: number };
    collapsedGroupIds: string[];
    nodeGroups?: AuthorizationGroup[];
    selectedElementIds: string[];
    panel: { activePanel: string; leftCollapsed: boolean; rightCollapsed: boolean };
  };
  viewDigest: string;
  viewVersion: number;
}

export interface WorkflowAuthoringSnapshot {
  id: string;
  workflowId: string;
  purpose: 'admission' | 'debug';
  behaviorDigest: string;
  viewDigest: string;
}

export type WorkflowReleaseChannel = 'stable' | 'beta' | 'canary';

export interface WorkflowProductionCandidate {
  id: string;
  workflowId: string;
  workflowAuthoringSnapshotId: string;
  candidateDigest: string;
  compilerVersion: string;
  schemaVersion: string;
  requiredSuites: string[];
  createdBy: string;
  createdAt: string;
}

export interface WorkflowProductionCandidateResult {
  snapshot: WorkflowAuthoringSnapshot;
  candidate: WorkflowProductionCandidate;
  created: boolean;
}

export interface WorkflowProductionValidationEvidence {
  id: string;
  workflowId: string;
  candidateId: string;
  candidateDigest: string;
  suite: string;
  result: 'passed' | 'failed' | 'inconclusive';
  reasonCodes: string[];
  findings: Array<{
    code: string;
    path: string;
    expected: string;
    actual: string;
    message?: string;
  }>;
  evidenceDigest: string;
  createdAt: string;
}

export interface WorkflowProductionAdmissionDecision {
  id: string;
  workflowId: string;
  candidateId: string;
  candidateDigest: string;
  outcome: 'approved' | 'denied' | 'revoked';
  reasonCodes: string[];
  decisionDigest: string;
  supersedesDecisionId?: string;
  createdAt: string;
}

export interface WorkflowProductionRevision {
  id: string;
  workflowId: string;
  candidateId: string;
  decisionId: string;
  digest: string;
  createdBy: string;
  createdAt: string;
}

export interface WorkflowProductionAdmissionResult {
  decision: WorkflowProductionAdmissionDecision;
  revision?: WorkflowProductionRevision;
}

export interface WorkflowProductionRelease {
  id: string;
  workflowId: string;
  revisionId: string;
  revisionDigest: string;
  channel: WorkflowReleaseChannel;
  releaseNotes: string;
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
  rolloutConstraints: string[];
  createdBy: string;
  createdAt: string;
  revoked: boolean;
  runtimeRevisionId?: string;
  revocationId?: string;
  revocationReasonCode?: string;
  revokedBy?: string;
  revokedAt?: string;
}

export interface WorkflowProductionRuntimeRevision {
  id: string;
  workflowId: string;
  workflowReleaseId: string;
  workflowRevisionId: string;
  workflowRevisionDigest: string;
  deploymentRevisionId: string;
  deploymentRevisionDigest: string;
  workflowPlanDigest: string;
  revisionDigest: string;
  createdAt: string;
}

export interface WorkflowProductionReleasePublication {
  release: WorkflowProductionRelease;
  deploymentRevision: {
    id: string;
    workflowId: string;
    workflowReleaseId: string;
    workflowRevisionId: string;
    workflowRevisionDigest: string;
    workflowPlanDigest: string;
    revisionDigest: string;
  };
  runtimeRevision: WorkflowProductionRuntimeRevision;
  runtimeCompositionRevisionId: string;
  runtimeCompositionRevisionDigest: string;
}

export interface CompileWorkflowDebugRuntimeRevisionRequest {
  candidateId?: string;
  environmentId?: string;
}

export interface WorkflowDebugRuntimeRevision {
  id: string;
  workflowId: string;
  workflowAuthoringSnapshotId: string;
  behaviorDigest: string;
  revisionDigest: string;
  workflowPlanDigest: string;
  triggers: Array<{
    triggerId: string;
    kind: 'manual' | 'http';
  }>;
  expiresAt: string;
}

export interface TriggerWorkflowDebugRuntimeExecutionRequest {
  triggerId?: string;
  kind?: string;
  deliveryKey?: string;
  payload: unknown;
}

export interface WorkflowDebugExecutionAdmission {
  executionId: string;
  workflowDebugRuntimeRevisionId: string;
  runtimeRevisionDigest: string;
  workflowPlanDigest: string;
  created: boolean;
}

export interface ExternalWorkflowImportPayload {
  export: string;
  scaffold: {
    metadata: WorkflowMetadata;
    executionRequirements: ExecutionRequirements;
    evaluationPolicy: EvaluationPolicy;
    observabilityPolicy: ObservabilityPolicy;
    dependencyRequirements: DependencyRequirement[];
    graph: {
      schemas: NamedSchema[];
      limits: WorkflowLimits;
    };
  };
}

export type WorkflowImportSource =
  | {
      kind: 'coze';
      version: 'coze.canvas/v1';
      coze: ExternalWorkflowImportPayload;
    }
  | {
      kind: 'bisheng';
      version: 'bisheng.flow/v1';
      bisheng: ExternalWorkflowImportPayload;
    };

export interface ImportWorkflowRequest {
  name: string;
  source: WorkflowImportSource;
}

export interface WorkflowImportResolutionItem {
  code: string;
  path: string;
  sourceElementId: string;
  message: string;
}

export interface ImportWorkflowResult {
  status: 'imported' | 'needs_resolution';
  workflow?: Workflow;
  diagnosticCodes: string[];
  resolutionItems: WorkflowImportResolutionItem[];
}
