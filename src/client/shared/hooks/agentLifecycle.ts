import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
  type UseQueryOptions
} from '@tanstack/react-query';
import {
  agentLifecycleApi,
  type Agent,
  type AgentConstructionSource,
  type AgentDraft,
  type AgentAdmissionResult,
  type AgentAdmissionStatus,
  type AgentRelease,
  type AgentRevisionSummary,
  type AgentAuthoringSnapshot,
  type AgentPluginView,
  type CompileAgentDebugRuntimeRevisionRequest,
  type ConstructionRun,
  type CreateAgentReleaseRequest,
  type AgentDebugExecutionAdmission,
  type AgentDebugRuntimeRevision,
  type DraftEditorDocument,
  type EditorDocument,
  type StartAgentConstructionRequest,
  type TriggerAgentDebugRuntimeExecutionRequest,
  type ValidationEvidence,
  type InstallationConfiguration,
  type CandidateConfigurationResolution,
  type OCIStudioSnapshot,
  type UpdateInstallationConfigurationRequest
} from '../api/agentLifecycle';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageDraft,
  SandboxRuntimePackageDraftValidation,
  SandboxRuntimePackageImageInspection
} from '../api/types';
import {
  workflowApi,
  type CompileWorkflowDebugRuntimeRevisionRequest,
  type ImportWorkflowRequest,
  type ImportWorkflowResult,
  type TriggerWorkflowDebugRuntimeExecutionRequest,
  type Workflow,
  type WorkflowApprover,
  type WorkflowAuthoringSnapshot,
  type WorkflowDebugExecutionAdmission,
  type WorkflowDebugRuntimeRevision,
  type WorkflowDraft,
  type WorkflowEditorDocument,
  type WorkflowAuthorizationMode,
  type WorkflowAuthorizationModeStatus
} from '../api/workflow';
import type { ApiError } from '../api/errors';
import type { AgentSpec, WorkflowSpec } from '../agentLifecycle';
import { queryKeys } from './queryKeys';

type QueryOptions<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>;

export function useAgents(options?: QueryOptions<Agent[]>) {
  return useQuery<Agent[], ApiError>({
    queryKey: queryKeys.agentLifecycle.agents,
    queryFn: agentLifecycleApi.listAgents,
    ...options
  });
}

export function useAgentPlugins(options?: QueryOptions<AgentPluginView[]>) {
  return useQuery<AgentPluginView[], ApiError>({
    queryKey: queryKeys.agentLifecycle.plugins,
    queryFn: agentLifecycleApi.listPlugins,
    ...options
  });
}

export function useSelfAgentPlugins(options?: QueryOptions<AgentPluginView[]>) {
  return useQuery<AgentPluginView[], ApiError>({
    queryKey: queryKeys.agentLifecycle.selfPlugins,
    queryFn: agentLifecycleApi.listSelfPlugins,
    ...options
  });
}

export function useAgent(agentId?: string, options?: QueryOptions<Agent>) {
  return useQuery<Agent, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.agent(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.getAgent(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useWorkflows(options?: QueryOptions<Workflow[]>) {
  return useQuery<Workflow[], ApiError>({
    queryKey: queryKeys.agentLifecycle.workflows,
    queryFn: workflowApi.listWorkflows,
    ...options
  });
}

export function useWorkflowApprovers(
  tenantId: string,
  options?: QueryOptions<{ members: WorkflowApprover[] }>
) {
  return useQuery<{ members: WorkflowApprover[] }, ApiError>({
    ...options,
    queryKey: ['workflow-approvers', tenantId],
    queryFn: workflowApi.listApprovers,
    enabled: Boolean(tenantId) && (options?.enabled ?? true)
  });
}

export function useWorkflowAuthorizationMode(
  options?: QueryOptions<WorkflowAuthorizationModeStatus>
) {
  return useQuery<WorkflowAuthorizationModeStatus, ApiError>({
    queryKey: queryKeys.agentLifecycle.workflowAuthorizationMode,
    queryFn: workflowApi.getAuthorizationMode,
    ...options
  });
}

export function useUpdateWorkflowAuthorizationMode(
  options?: UseMutationOptions<WorkflowAuthorizationModeStatus, ApiError, WorkflowAuthorizationMode>
) {
  const queryClient = useQueryClient();
  return useMutation<WorkflowAuthorizationModeStatus, ApiError, WorkflowAuthorizationMode>({
    ...options,
    mutationFn: workflowApi.updateAuthorizationMode,
    onSuccess: async (status, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.workflowAuthorizationMode, status);
      await options?.onSuccess?.(status, variables, context, mutationContext);
    }
  });
}

/** Marketplace surface: member-scoped tenant workflow catalog. */
export function useSelfWorkflows(options?: QueryOptions<Workflow[]>) {
  return useQuery<Workflow[], ApiError>({
    queryKey: queryKeys.agentLifecycle.selfWorkflows,
    queryFn: workflowApi.listSelfWorkflows,
    ...options
  });
}

export function useWorkflow(workflowId?: string, options?: QueryOptions<Workflow>) {
  return useQuery<Workflow, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.workflow(workflowId ?? 'none'),
    queryFn: () => workflowApi.getWorkflow(requireID(workflowId)),
    enabled: Boolean(workflowId) && (options?.enabled ?? true)
  });
}

export function useRenameWorkflow(
  options?: UseMutationOptions<
    Workflow,
    ApiError,
    { workflowId: string; expectedVersion: number; name: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    Workflow,
    ApiError,
    { workflowId: string; expectedVersion: number; name: string }
  >({
    ...options,
    mutationFn: ({ workflowId, expectedVersion, name }) =>
      workflowApi.renameWorkflow(workflowId, { expectedVersion, name }),
    onSuccess: async (workflow, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.workflow(workflow.id), workflow);
      queryClient.setQueryData<Workflow[]>(queryKeys.agentLifecycle.workflows, (current) =>
        current?.map((item) => (item.id === workflow.id ? workflow : item))
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.workflows });
      await options?.onSuccess?.(workflow, variables, context, mutationContext);
    }
  });
}

export function useCreateAgent(
  options?: UseMutationOptions<Agent, ApiError, { name: string; spec: AgentSpec }>
) {
  const queryClient = useQueryClient();
  return useMutation<Agent, ApiError, { name: string; spec: AgentSpec }>({
    ...options,
    mutationFn: agentLifecycleApi.createAgent,
    onSuccess: async (agent, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.agent(agent.id), agent);
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.agents });
      await options?.onSuccess?.(agent, variables, context, mutationContext);
    }
  });
}

export function useCreateWorkflow(
  options?: UseMutationOptions<Workflow, ApiError, { name: string; spec: WorkflowSpec }>
) {
  const queryClient = useQueryClient();
  return useMutation<Workflow, ApiError, { name: string; spec: WorkflowSpec }>({
    ...options,
    mutationFn: workflowApi.createWorkflow,
    onSuccess: async (workflow, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.workflow(workflow.id), workflow);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.workflows }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.selfWorkflows })
      ]);
      await options?.onSuccess?.(workflow, variables, context, mutationContext);
    }
  });
}

export function useImportWorkflow(
  options?: UseMutationOptions<ImportWorkflowResult, ApiError, ImportWorkflowRequest>
) {
  const queryClient = useQueryClient();
  return useMutation<ImportWorkflowResult, ApiError, ImportWorkflowRequest>({
    ...options,
    mutationFn: workflowApi.importWorkflow,
    onSuccess: async (result, variables, context, mutationContext) => {
      if (result.workflow) {
        queryClient.setQueryData(
          queryKeys.agentLifecycle.workflow(result.workflow.id),
          result.workflow
        );
        await queryClient.invalidateQueries({
          queryKey: queryKeys.agentLifecycle.workflows
        });
      }
      await options?.onSuccess?.(result, variables, context, mutationContext);
    }
  });
}

export function useBindAgentWorkflow(
  options?: UseMutationOptions<Agent, ApiError, { agentId: string; workflowId: string }>
) {
  const queryClient = useQueryClient();
  return useMutation<Agent, ApiError, { agentId: string; workflowId: string }>({
    ...options,
    mutationFn: ({ agentId, workflowId }) => agentLifecycleApi.bindWorkflow(agentId, workflowId),
    onSuccess: async (agent, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.agent(agent.id), agent);
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.agents });
      await options?.onSuccess?.(agent, variables, context, mutationContext);
    }
  });
}

export function useUnbindAgentWorkflow(
  options?: UseMutationOptions<Agent, ApiError, { agentId: string }>
) {
  const queryClient = useQueryClient();
  return useMutation<Agent, ApiError, { agentId: string }>({
    ...options,
    mutationFn: ({ agentId }) => agentLifecycleApi.unbindWorkflow(agentId),
    onSuccess: async (agent, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.agent(agent.id), agent);
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.agents });
      await options?.onSuccess?.(agent, variables, context, mutationContext);
    }
  });
}

export function useWorkflowDraft(workflowId?: string, options?: QueryOptions<WorkflowDraft>) {
  return useQuery<WorkflowDraft, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.workflowDraft(workflowId ?? 'none'),
    queryFn: () => workflowApi.getDraft(requireID(workflowId)),
    enabled: Boolean(workflowId) && (options?.enabled ?? true)
  });
}

export function useUpdateWorkflowDraft(
  options?: UseMutationOptions<
    WorkflowDraft,
    ApiError,
    { workflowId: string; expectedVersion: number; spec: WorkflowSpec }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    WorkflowDraft,
    ApiError,
    { workflowId: string; expectedVersion: number; spec: WorkflowSpec }
  >({
    ...options,
    mutationFn: ({ workflowId, expectedVersion, spec }) =>
      workflowApi.updateDraft(workflowId, { expectedVersion, spec }),
    onSuccess: async (draft, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.workflowDraft(draft.workflowId), draft);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.workflow(draft.workflowId)
      });
      await options?.onSuccess?.(draft, variables, context, mutationContext);
    }
  });
}

export function useWorkflowEditorDocument(
  workflowId?: string,
  options?: QueryOptions<WorkflowEditorDocument>
) {
  return useQuery<WorkflowEditorDocument, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.workflowEditor(workflowId ?? 'none'),
    queryFn: () => workflowApi.getEditorDocument(requireID(workflowId)),
    enabled: Boolean(workflowId) && (options?.enabled ?? true)
  });
}

export function useUpdateWorkflowEditorDocument(
  options?: UseMutationOptions<
    WorkflowEditorDocument,
    ApiError,
    {
      workflowId: string;
      expectedVersion: number;
      document: WorkflowEditorDocument['document'];
    }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    WorkflowEditorDocument,
    ApiError,
    {
      workflowId: string;
      expectedVersion: number;
      document: WorkflowEditorDocument['document'];
    }
  >({
    ...options,
    mutationFn: ({ workflowId, expectedVersion, document }) =>
      workflowApi.updateEditorDocument(workflowId, { expectedVersion, document }),
    onSuccess: (editor, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.workflowEditor(editor.workflowId), editor);
      options?.onSuccess?.(editor, variables, context, mutationContext);
    }
  });
}

export function useCreateWorkflowDebugSnapshot(
  options?: UseMutationOptions<WorkflowAuthoringSnapshot, ApiError, string>
) {
  return useMutation<WorkflowAuthoringSnapshot, ApiError, string>({
    ...options,
    mutationFn: workflowApi.createWorkflowDebugSnapshot
  });
}

export function useCompileWorkflowDebugRuntimeRevision(
  options?: UseMutationOptions<
    WorkflowDebugRuntimeRevision,
    ApiError,
    {
      workflowId: string;
      workflowAuthoringSnapshotId: string;
      body?: CompileWorkflowDebugRuntimeRevisionRequest;
    }
  >
) {
  return useMutation<
    WorkflowDebugRuntimeRevision,
    ApiError,
    {
      workflowId: string;
      workflowAuthoringSnapshotId: string;
      body?: CompileWorkflowDebugRuntimeRevisionRequest;
    }
  >({
    ...options,
    mutationFn: ({ workflowId, workflowAuthoringSnapshotId, body }) =>
      workflowApi.compileWorkflowDebugRuntimeRevision(workflowId, workflowAuthoringSnapshotId, body)
  });
}

export function useTriggerWorkflowDebugRuntimeExecution(
  options?: UseMutationOptions<
    WorkflowDebugExecutionAdmission,
    ApiError,
    {
      workflowId: string;
      workflowDebugRuntimeRevisionId: string;
      body: TriggerWorkflowDebugRuntimeExecutionRequest;
    }
  >
) {
  return useMutation<
    WorkflowDebugExecutionAdmission,
    ApiError,
    {
      workflowId: string;
      workflowDebugRuntimeRevisionId: string;
      body: TriggerWorkflowDebugRuntimeExecutionRequest;
    }
  >({
    ...options,
    mutationFn: ({ workflowId, workflowDebugRuntimeRevisionId, body }) =>
      workflowApi.triggerWorkflowDebugRuntimeExecution(
        workflowId,
        workflowDebugRuntimeRevisionId,
        body
      )
  });
}

export function useAgentDraft(agentId?: string, options?: QueryOptions<AgentDraft>) {
  return useQuery<AgentDraft, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.draft(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.getDraft(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useAgentEditorDocument(
  agentId?: string,
  options?: QueryOptions<DraftEditorDocument>
) {
  return useQuery<DraftEditorDocument, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.editor(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.getEditorDocument(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useAgentConstructionRun(
  agentId?: string,
  runId?: string,
  options?: QueryOptions<ConstructionRun>
) {
  return useQuery<ConstructionRun, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.construction(agentId ?? 'none', runId ?? 'none'),
    queryFn: () => agentLifecycleApi.getConstruction(requireID(agentId), requireID(runId)),
    enabled: Boolean(agentId && runId) && (options?.enabled ?? true),
    refetchInterval:
      options?.refetchInterval ??
      ((query) =>
        query.state.data && isConstructionTerminal(query.state.data.status) ? false : 1500)
  });
}

export function useAgentConstructionRuns(
  agentId?: string,
  sourceKind: AgentConstructionSource['kind'] = 'oci',
  options?: QueryOptions<ConstructionRun[]>
) {
  return useQuery<ConstructionRun[], ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.constructions(agentId ?? 'none', sourceKind),
    queryFn: () => agentLifecycleApi.listConstructions(requireID(agentId), sourceKind),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useOCIStudioSnapshot(agentId?: string, options?: QueryOptions<OCIStudioSnapshot>) {
  return useQuery<OCIStudioSnapshot, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.getOCIStudioSnapshot(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useCandidateConfiguration(
  agentId?: string,
  candidateId?: string,
  options?: QueryOptions<CandidateConfigurationResolution>
) {
  return useQuery<CandidateConfigurationResolution, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.candidateConfiguration(
      agentId ?? 'none',
      candidateId ?? 'none'
    ),
    queryFn: () =>
      agentLifecycleApi.getCandidateConfiguration(requireID(agentId), requireID(candidateId)),
    enabled: Boolean(agentId && candidateId) && (options?.enabled ?? true)
  });
}

export function useResolveCandidateConfiguration(
  options?: UseMutationOptions<
    CandidateConfigurationResolution,
    ApiError,
    { agentId: string; candidateId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    CandidateConfigurationResolution,
    ApiError,
    { agentId: string; candidateId: string }
  >({
    ...options,
    mutationFn: ({ agentId, candidateId }) =>
      agentLifecycleApi.resolveCandidateConfiguration(agentId, candidateId),
    onSuccess: async (configuration, variables, context, mutationContext) => {
      queryClient.setQueryData(
        queryKeys.agentLifecycle.candidateConfiguration(
          configuration.agentId,
          configuration.candidateId
        ),
        configuration
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(configuration.agentId)
      });
      await options?.onSuccess?.(configuration, variables, context, mutationContext);
    }
  });
}

export function useAgentRevisions(
  agentId?: string,
  options?: QueryOptions<AgentRevisionSummary[]>
) {
  return useQuery<AgentRevisionSummary[], ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.revisions(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.listRevisions(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useAgentEvidence(
  agentId?: string,
  candidateId?: string,
  options?: QueryOptions<ValidationEvidence[]>
) {
  return useQuery<ValidationEvidence[], ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.evidence(agentId ?? 'none', candidateId ?? 'none'),
    queryFn: () => agentLifecycleApi.listEvidence(requireID(agentId), requireID(candidateId)),
    enabled: Boolean(agentId && candidateId) && (options?.enabled ?? true)
  });
}

export function useAgentAdmissionStatus(
  agentId?: string,
  candidateId?: string,
  options?: QueryOptions<AgentAdmissionStatus>
) {
  return useQuery<AgentAdmissionStatus, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.admission(agentId ?? 'none', candidateId ?? 'none'),
    queryFn: () => agentLifecycleApi.getAdmissionStatus(requireID(agentId), requireID(candidateId)),
    enabled: Boolean(agentId && candidateId) && (options?.enabled ?? true)
  });
}

export function useAgentReleases(agentId?: string, options?: QueryOptions<AgentRelease[]>) {
  return useQuery<AgentRelease[], ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.releases(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.listReleases(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useUpdateAgentDraft(
  options?: UseMutationOptions<
    AgentDraft,
    ApiError,
    { agentId: string; expectedVersion: number; spec: AgentSpec }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    AgentDraft,
    ApiError,
    { agentId: string; expectedVersion: number; spec: AgentSpec }
  >({
    ...options,
    mutationFn: ({ agentId, expectedVersion, spec }) =>
      agentLifecycleApi.updateDraft(agentId, { expectedVersion, spec }),
    onSuccess: async (draft, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.draft(draft.agentId), draft);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.agent(draft.agentId)
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(draft.agentId)
      });
      await options?.onSuccess?.(draft, variables, context, mutationContext);
    }
  });
}

export function useAgentRuntimePackageDraft(
  agentId?: string,
  options?: QueryOptions<SandboxRuntimePackageDraft>
) {
  return useQuery<SandboxRuntimePackageDraft, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.runtimePackageDraft(agentId ?? 'none'),
    queryFn: () => agentLifecycleApi.getRuntimePackageDraft(requireID(agentId)),
    enabled: Boolean(agentId) && (options?.enabled ?? true)
  });
}

export function useInstallationConfiguration(
  installationId?: string,
  environmentId = 'production',
  options?: QueryOptions<InstallationConfiguration>
) {
  return useQuery<InstallationConfiguration, ApiError>({
    ...options,
    queryKey: queryKeys.agentLifecycle.installationConfiguration(
      installationId ?? 'none',
      environmentId
    ),
    queryFn: () =>
      agentLifecycleApi.getInstallationConfiguration(requireID(installationId), environmentId),
    enabled: Boolean(installationId) && (options?.enabled ?? true)
  });
}

export function useUpdateInstallationConfiguration(
  options?: UseMutationOptions<
    InstallationConfiguration,
    ApiError,
    { installationId: string; body: UpdateInstallationConfigurationRequest }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    InstallationConfiguration,
    ApiError,
    { installationId: string; body: UpdateInstallationConfigurationRequest }
  >({
    ...options,
    mutationFn: ({ installationId, body }) =>
      agentLifecycleApi.updateInstallationConfiguration(installationId, body),
    onSuccess: async (configuration, variables, context, mutationContext) => {
      queryClient.setQueryData(
        queryKeys.agentLifecycle.installationConfiguration(
          configuration.installationId,
          configuration.environmentId
        ),
        configuration
      );
      await options?.onSuccess?.(configuration, variables, context, mutationContext);
    }
  });
}

export function useUpdateAgentRuntimePackageDraft(
  options?: UseMutationOptions<
    SandboxRuntimePackageDraft,
    ApiError,
    { agentId: string; expectedVersion: number; manifest: SandboxPackageManifest }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    SandboxRuntimePackageDraft,
    ApiError,
    { agentId: string; expectedVersion: number; manifest: SandboxPackageManifest }
  >({
    ...options,
    mutationFn: ({ agentId, expectedVersion, manifest }) =>
      agentLifecycleApi.updateRuntimePackageDraft(agentId, { expectedVersion, manifest }),
    onSuccess: async (draft, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.runtimePackageDraft(draft.agentId), draft);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(draft.agentId)
      });
      await options?.onSuccess?.(draft, variables, context, mutationContext);
    }
  });
}

export function useValidateAgentRuntimePackageDraft(
  options?: UseMutationOptions<
    SandboxRuntimePackageDraftValidation,
    ApiError,
    { agentId: string; manifest: SandboxPackageManifest }
  >
) {
  return useMutation<
    SandboxRuntimePackageDraftValidation,
    ApiError,
    { agentId: string; manifest: SandboxPackageManifest }
  >({
    ...options,
    mutationFn: ({ agentId, manifest }) =>
      agentLifecycleApi.validateRuntimePackageDraft(agentId, manifest)
  });
}

export function useInspectAgentRuntimePackageImage(
  options?: UseMutationOptions<
    SandboxRuntimePackageImageInspection,
    ApiError,
    { agentId: string; imageReference: string }
  >
) {
  return useMutation<
    SandboxRuntimePackageImageInspection,
    ApiError,
    { agentId: string; imageReference: string }
  >({
    ...options,
    mutationFn: ({ agentId, imageReference }) =>
      agentLifecycleApi.inspectRuntimePackageImage(agentId, imageReference)
  });
}

export function useUpdateAgentEditorDocument(
  options?: UseMutationOptions<
    DraftEditorDocument,
    ApiError,
    { agentId: string; expectedVersion: number; document: EditorDocument }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    DraftEditorDocument,
    ApiError,
    { agentId: string; expectedVersion: number; document: EditorDocument }
  >({
    ...options,
    mutationFn: ({ agentId, expectedVersion, document }) =>
      agentLifecycleApi.updateEditorDocument(agentId, { expectedVersion, document }),
    onSuccess: (editor, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.editor(editor.agentId), editor);
      options?.onSuccess?.(editor, variables, context, mutationContext);
    }
  });
}

export function useCreateAgentDebugSnapshot(
  options?: UseMutationOptions<AgentAuthoringSnapshot, ApiError, string>
) {
  return useMutation<AgentAuthoringSnapshot, ApiError, string>({
    ...options,
    mutationFn: agentLifecycleApi.createAgentDebugSnapshot
  });
}

export function useCompileAgentDebugRuntimeRevision(
  options?: UseMutationOptions<
    AgentDebugRuntimeRevision,
    ApiError,
    {
      agentId: string;
      agentAuthoringSnapshotId: string;
      body?: CompileAgentDebugRuntimeRevisionRequest;
    }
  >
) {
  return useMutation<
    AgentDebugRuntimeRevision,
    ApiError,
    {
      agentId: string;
      agentAuthoringSnapshotId: string;
      body?: CompileAgentDebugRuntimeRevisionRequest;
    }
  >({
    ...options,
    mutationFn: ({ agentId, agentAuthoringSnapshotId, body }) =>
      agentLifecycleApi.compileAgentDebugRuntimeRevision(agentId, agentAuthoringSnapshotId, body)
  });
}

export function useTriggerAgentDebugRuntimeExecution(
  options?: UseMutationOptions<
    AgentDebugExecutionAdmission,
    ApiError,
    {
      agentId: string;
      agentDebugRuntimeRevisionId: string;
      body: TriggerAgentDebugRuntimeExecutionRequest;
    }
  >
) {
  return useMutation<
    AgentDebugExecutionAdmission,
    ApiError,
    {
      agentId: string;
      agentDebugRuntimeRevisionId: string;
      body: TriggerAgentDebugRuntimeExecutionRequest;
    }
  >({
    ...options,
    mutationFn: ({ agentId, agentDebugRuntimeRevisionId, body }) =>
      agentLifecycleApi.triggerAgentDebugRuntimeExecution(
        agentId,
        agentDebugRuntimeRevisionId,
        body
      )
  });
}

export function useStartAgentConstruction(
  options?: UseMutationOptions<
    ConstructionRun,
    ApiError,
    { agentId: string; body: StartAgentConstructionRequest }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<
    ConstructionRun,
    ApiError,
    { agentId: string; body: StartAgentConstructionRequest }
  >({
    ...options,
    mutationFn: ({ agentId, body }) => agentLifecycleApi.startConstruction(agentId, body),
    onSuccess: async (run, variables, context, mutationContext) => {
      queryClient.setQueryData(queryKeys.agentLifecycle.construction(run.agentId, run.id), run);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.constructions(run.agentId, run.sourceKind ?? 'oci')
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(run.agentId)
      });
      await options?.onSuccess?.(run, variables, context, mutationContext);
    }
  });
}

export function useStartAgentValidation(
  options?: UseMutationOptions<
    ValidationEvidence[],
    ApiError,
    { agentId: string; candidateId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<ValidationEvidence[], ApiError, { agentId: string; candidateId: string }>({
    ...options,
    mutationFn: ({ agentId, candidateId }) =>
      agentLifecycleApi.startValidation(agentId, candidateId),
    onSuccess: async (evidence, variables, context, mutationContext) => {
      queryClient.setQueryData(
        queryKeys.agentLifecycle.evidence(variables.agentId, variables.candidateId),
        evidence
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.admission(variables.agentId, variables.candidateId)
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(variables.agentId)
      });
      await options?.onSuccess?.(evidence, variables, context, mutationContext);
    }
  });
}

export function useRequestAgentAdmission(
  options?: UseMutationOptions<
    AgentAdmissionResult,
    ApiError,
    { agentId: string; candidateId: string }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<AgentAdmissionResult, ApiError, { agentId: string; candidateId: string }>({
    ...options,
    mutationFn: ({ agentId, candidateId }) =>
      agentLifecycleApi.requestAdmission(agentId, candidateId),
    onSuccess: async (result, variables, context, mutationContext) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.agentLifecycle.admission(variables.agentId, variables.candidateId)
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.agentLifecycle.revisions(variables.agentId)
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(variables.agentId)
        })
      ]);
      await options?.onSuccess?.(result, variables, context, mutationContext);
    }
  });
}

export function useCreateAgentRelease(
  options?: UseMutationOptions<
    AgentRelease,
    ApiError,
    { agentId: string; body: CreateAgentReleaseRequest }
  >
) {
  const queryClient = useQueryClient();
  return useMutation<AgentRelease, ApiError, { agentId: string; body: CreateAgentReleaseRequest }>({
    ...options,
    mutationFn: ({ agentId, body }) => agentLifecycleApi.createRelease(agentId, body),
    onSuccess: async (release, variables, context, mutationContext) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentLifecycle.agents });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.releases(release.agentId)
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentLifecycle.ociStudioSnapshot(release.agentId)
      });
      await options?.onSuccess?.(release, variables, context, mutationContext);
    }
  });
}

function requireID(value?: string) {
  if (!value) throw new Error('Agent Lifecycle resource ID is required.');
  return value;
}

function isConstructionTerminal(status: ConstructionRun['status']) {
  return ['succeeded', 'needs_resolution', 'blocked', 'cancelled', 'failed_permanent'].includes(
    status
  );
}
