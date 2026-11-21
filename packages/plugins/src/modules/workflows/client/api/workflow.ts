import type { WorkflowSpec } from '@keeco/contracts/graph-definition';
import type {
  PluginProviderSelection,
  PluginResolution
} from '@keeco/shared/api/types/agentLifecycle';
import { apiQuery, apiUpdate, apiCommand, apiRequest } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import {
  type WorkflowApprover,
  type WorkflowAuthorizationMode,
  type WorkflowAuthorizationModeStatus,
  type Workflow,
  type WorkflowDraft,
  type WorkflowEditorDocument,
  type WorkflowAuthoringSnapshot,
  type WorkflowReleaseChannel,
  type WorkflowProductionCandidateResult,
  type WorkflowProductionValidationEvidence,
  type WorkflowProductionAdmissionDecision,
  type WorkflowProductionRevision,
  type WorkflowProductionAdmissionResult,
  type WorkflowProductionRelease,
  type WorkflowProductionRuntimeRevision,
  type WorkflowProductionReleasePublication,
  type CompileWorkflowDebugRuntimeRevisionRequest,
  type WorkflowDebugRuntimeRevision,
  type TriggerWorkflowDebugRuntimeExecutionRequest,
  type WorkflowDebugExecutionAdmission,
  type ImportWorkflowRequest,
  type ImportWorkflowResult
} from '@keeco/shared/api/types/workflow';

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
export type {
  WorkflowApprover,
  WorkflowGraphKindCount,
  WorkflowGraphSummary,
  WorkflowUsageSummary,
  WorkflowAuthorizationMode,
  WorkflowAuthorizationModeStatus,
  Workflow,
  WorkflowDraft,
  WorkflowEditorDocument,
  WorkflowAuthoringSnapshot,
  WorkflowReleaseChannel,
  WorkflowProductionCandidate,
  WorkflowProductionCandidateResult,
  WorkflowProductionValidationEvidence,
  WorkflowProductionAdmissionDecision,
  WorkflowProductionRevision,
  WorkflowProductionAdmissionResult,
  WorkflowProductionRelease,
  WorkflowProductionRuntimeRevision,
  WorkflowProductionReleasePublication,
  CompileWorkflowDebugRuntimeRevisionRequest,
  WorkflowDebugRuntimeRevision,
  TriggerWorkflowDebugRuntimeExecutionRequest,
  WorkflowDebugExecutionAdmission,
  ExternalWorkflowImportPayload,
  WorkflowImportSource,
  ImportWorkflowRequest,
  WorkflowImportResolutionItem,
  ImportWorkflowResult
} from '@keeco/shared/api/types/workflow';
