import type { AssetDisplayMetadata } from '../assetLocalization';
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
import type {
  AuthorizationGroup,
  PluginProviderSelection,
  PluginResolution
} from './agentLifecycle';
import { apiQuery, apiUpdate, apiCommand, apiRequest } from './client';
import { ApiError } from './errors';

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

function isWorkflow(value: unknown): value is Workflow {
  if (!value || typeof value !== 'object') return false;
  const workflow = value as Partial<Workflow>;
  return (
    typeof workflow.id === 'string' &&
    typeof workflow.name === 'string' &&
    typeof workflow.version === 'number'
  );
}

function readWorkflowList(payload: unknown): Workflow[] {
  const data = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data) || !data.every(isWorkflow)) {
    throw new ApiError(502, '工作流列表响应格式无效，请刷新后重试', payload);
  }
  return data;
}

export const workflowApi = {
  listApprovers: () => apiQuery<{ members: WorkflowApprover[] }>('/api/v1/workflows/approvers'),
  listWorkflows: async () => readWorkflowList(await apiQuery<unknown>('/api/v1/workflows')),
  /** Account catalog across current resource memberships; no client-selected workspace. */
  listSelfWorkflows: async (signal?: AbortSignal): Promise<Workflow[]> => {
    const rows = new Map<string, Workflow>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const payload = await apiRequest<unknown>('/api/self/v1/workflows', {
        recoverRead: true,
        query: { cursor },
        signal
      });
      for (const item of readWorkflowList(payload)) rows.set(item.id, item);
      const next =
        payload && typeof payload === 'object' && 'nextCursor' in payload
          ? payload.nextCursor
          : undefined;
      if (
        next !== undefined &&
        next !== null &&
        (typeof next !== 'string' || next.length === 0 || cursors.has(next))
      )
        throw new ApiError(502, '工作流目录分页响应无效，请重试', payload);
      cursor = typeof next === 'string' ? next : undefined;
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return [...rows.values()];
  },
  getAuthorizationMode: () =>
    apiQuery<WorkflowAuthorizationModeStatus>('/api/v1/workflows/authorization-mode'),
  updateAuthorizationMode: (mode: WorkflowAuthorizationMode) =>
    apiCommand<WorkflowAuthorizationModeStatus>('/api/v1/workflows/authorization-mode', {
      mode
    }),
  createWorkflow: (body: {
    name: import('@keeco/contracts').AssetText;
    i18n?: import('@keeco/contracts').AssetI18n;
    spec: WorkflowSpec;
  }) => apiCommand<Workflow>('/api/v1/workflows', body),
  importWorkflow: (body: ImportWorkflowRequest) =>
    apiCommand<ImportWorkflowResult>('/api/v1/workflows/imports', body),
  getWorkflow: (workflowId: string) =>
    apiQuery<Workflow>('/api/v1/workflows/detail', { query: { workflowId } }),
  renameWorkflow: (workflowId: string, body: { expectedVersion: number; name: string }) =>
    apiUpdate<Workflow>('/api/v1/workflows/rename', body, { query: { workflowId } }),
  getDraft: (workflowId: string) =>
    apiQuery<WorkflowDraft>('/api/v1/workflows/draft', { query: { workflowId } }),
  updateDraft: (workflowId: string, body: { expectedVersion: number; spec: WorkflowSpec }) =>
    apiUpdate<WorkflowDraft>('/api/v1/workflows/draft/save', body, { query: { workflowId } }),
  getEditorDocument: (workflowId: string) =>
    apiQuery<WorkflowEditorDocument>('/api/v1/workflows/editor-document', {
      query: { workflowId }
    }),
  updateEditorDocument: (
    workflowId: string,
    body: { expectedVersion: number; document: WorkflowEditorDocument['document'] }
  ) =>
    apiUpdate<WorkflowEditorDocument>('/api/v1/workflows/editor-document/save', body, {
      query: { workflowId }
    }),
  createWorkflowDebugSnapshot: (workflowId: string) =>
    apiCommand<WorkflowAuthoringSnapshot>('/api/v1/workflows/debug-snapshots', undefined, {
      query: { workflowId: workflowId }
    }),
  compileWorkflowDebugRuntimeRevision: (
    workflowId: string,
    workflowAuthoringSnapshotId: string,
    body: CompileWorkflowDebugRuntimeRevisionRequest = {}
  ) =>
    apiCommand<WorkflowDebugRuntimeRevision>(
      '/api/v1/workflows/debug-snapshots/runtime-revisions',
      body,
      {
        query: { workflowId: workflowId, workflowAuthoringSnapshotId: workflowAuthoringSnapshotId }
      }
    ),
  triggerWorkflowDebugRuntimeExecution: (
    workflowId: string,
    workflowDebugRuntimeRevisionId: string,
    body: TriggerWorkflowDebugRuntimeExecutionRequest
  ) =>
    apiCommand<WorkflowDebugExecutionAdmission>(
      '/api/v1/workflows/debug-runtime-revisions/executions',
      body,
      {
        query: {
          workflowId: workflowId,
          workflowDebugRuntimeRevisionId: workflowDebugRuntimeRevisionId
        }
      }
    ),
  createProductionCandidate: (workflowId: string) =>
    apiCommand<WorkflowProductionCandidateResult>('/api/v1/workflows/candidates', undefined, {
      query: { workflowId: workflowId }
    }),
  resolveCandidatePlugins: (
    workflowId: string,
    candidateId: string,
    selections: PluginProviderSelection[]
  ) =>
    apiCommand<Array<Omit<PluginResolution, 'agentId'> & { workflowId: string }>>(
      '/api/v1/workflows/candidates/plugin-resolutions',
      { selections },
      { query: { workflowId, candidateId } }
    ),
  validateProductionCandidate: (workflowId: string, candidateId: string) =>
    apiCommand<WorkflowProductionValidationEvidence[]>(
      '/api/v1/workflows/candidates/validations',
      undefined,
      { query: { workflowId: workflowId, candidateId: candidateId } }
    ),
  admitProductionCandidate: (workflowId: string, candidateId: string) =>
    apiCommand<WorkflowProductionAdmissionResult>(
      '/api/v1/workflows/candidates/admission-decisions',
      undefined,
      { query: { workflowId: workflowId, candidateId: candidateId } }
    ),
  revokeProductionAdmission: (
    workflowId: string,
    candidateId: string,
    decisionId: string,
    reasonCodes: string[]
  ) =>
    apiCommand<WorkflowProductionAdmissionDecision>(
      '/api/v1/workflows/candidates/admission-decisions/revocations',
      { reasonCodes },
      { query: { workflowId: workflowId, candidateId: candidateId, decisionId: decisionId } }
    ),
  listProductionRevisions: (workflowId: string) =>
    apiQuery<WorkflowProductionRevision[]>('/api/v1/workflows/revisions', {
      query: { workflowId: workflowId }
    }),
  getProductionRevision: (workflowId: string, revisionId: string) =>
    apiQuery<WorkflowProductionRevision & { canonicalSpec: WorkflowSpec }>(
      '/api/v1/workflows/revisions/detail',
      { query: { workflowId, revisionId } }
    ),
  createProductionRelease: (
    workflowId: string,
    body: {
      revisionId: string;
      channel: WorkflowReleaseChannel;
      releaseNotes: string;
      i18n?: import('@keeco/contracts').AssetI18n | undefined;
      rolloutConstraints: string[];
      environmentId: string;
      executionMode?: 'auto' | 'sandbox' | 'platform' | 'external';
      providerId?: string;
      externalRouteRef?: string;
    }
  ) =>
    apiCommand<WorkflowProductionReleasePublication>('/api/v1/workflows/releases', body, {
      query: { workflowId: workflowId }
    }),
  listProductionReleases: (workflowId: string) =>
    apiQuery<WorkflowProductionRelease[]>('/api/v1/workflows/releases', {
      query: { workflowId: workflowId }
    }),
  revokeProductionRelease: (workflowId: string, releaseId: string, reasonCode: string) =>
    apiCommand<{ id: string; workflowId: string; releaseId: string; reasonCode: string }>(
      '/api/v1/workflows/releases/revocations',
      { reasonCode },
      { query: { workflowId: workflowId, releaseId: releaseId } }
    ),
  getProductionRuntime: (workflowId: string, runtimeRevisionId: string) =>
    apiQuery<WorkflowProductionRuntimeRevision>('/api/v1/workflows/runtime-revisions/detail', {
      query: { workflowId: workflowId, workflowRuntimeRevisionId: runtimeRevisionId }
    })
};
