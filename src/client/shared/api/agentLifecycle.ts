import type { AssetDisplayMetadata } from '../assetLocalization';
import type { AgentSpec } from '../agentLifecycle';
import {
  apiRemove,
  apiQuery,
  apiUpdate,
  apiCommand,
  apiUpsert,
  apiResponse,
  apiGet
} from './client';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageDraft,
  SandboxRuntimePackageDraftValidation,
  RuntimePackageCompilation,
  SandboxRuntimePackageImageInspection,
  SandboxRuntimePackageImageFile,
  SandboxRuntimePackageImageFileEntry,
  SandboxRuntimePackageImageFileInventory,
  UpdateSandboxRuntimePackageDraftRequest
} from './types';

/** Request-scoped registry credentials; never persisted by the platform. */
export interface RuntimePackageImageRegistryCredentials {
  username: string;
  password: string;
}

export interface WorkflowSecurityMaterial {
  key: 'ucp-dap-authorization';
  pluginKey: 'ucp_dap_history';
  definitionRevisionDigest: string;
  operations: string[];
  available: boolean;
  unavailableReason?: string;
  defaultApproverUserId?: string;
}

/** Conversational agent authoring record. Independent of Workflow. */
export interface Agent extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  id: string;
  name: import('@keeco/contracts').AssetText;
  /** Draft metadata.description when returned by list/detail projections. */
  description?: import('@keeco/contracts').AssetText;
  /** Bound independent Workflow id; omitted means unbound. */
  boundWorkflowId?: string;
  /**
   * Server-side avatar identity (T1): a bundled static asset path or
   * `attachment:<id>` on the agent attachment plane. Omitted means the
   * platform default; never a data URL.
   */
  avatarRef?: string;
  version: number;
  /** Latest construction source kind; list projection defaults to native. */
  sourceKind?: 'native' | 'git' | 'oci' | 'source' | 'template';
  /** Catalog inspection readiness from the latest construction artifact report. */
  inspectionStatus?:
    | 'not_started'
    | 'running'
    | 'passed'
    | 'failed'
    | 'blocked'
    | 'risk_accepted'
    | 'not_applicable';
  /** Runtime package / platform environment readiness for the catalog table. */
  environmentStatus?: 'platform' | 'not_configured' | 'ready' | 'needs_resolution' | 'blocked';
  /** Latest non-revoked release channel, or not_released. */
  releaseStatus?: 'not_released' | 'stable' | 'beta' | 'canary';
  createdBy?: string;
  updatedBy?: string;
}

export interface AgentDraft {
  id: string;
  agentId: string;
  spec: AgentSpec;
  digest: string;
  version: number;
  /**
   * Post-save agent projection returned by the unified draft update (T1) so
   * the studio can reset pending binding/avatar state from the server row.
   */
  agent?: Agent;
}

export interface EditorNodeView {
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EditorViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface EditorPanelState {
  activePanel: string;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

/**
 * Presentation-only grouping for a generated UCP/DAP authorization recipe.
 * The workflow graph continues to persist every member node and edge; this
 * metadata only controls how the editor projects that graph on the canvas.
 */
export interface AuthorizationGroup {
  id: string;
  kind: 'ucp_dap_authorization';
  nodeIds: string[];
  entryNodeId: string;
  exitNodeId: string;
  x: number;
  y: number;
}

export interface EditorDocument {
  nodeViews: EditorNodeView[];
  viewport: EditorViewport;
  collapsedGroupIds: string[];
  nodeGroups?: AuthorizationGroup[];
  selectedElementIds: string[];
  panel: EditorPanelState;
}

export interface DraftEditorDocument {
  id: string;
  agentId: string;
  draftId: string;
  document: EditorDocument;
  viewDigest: string;
  viewVersion: number;
}

// The legacy agent debug compile API (debug-snapshots / debug runtime
// revisions / debug execution admission) was retired with its server routes:
// debug conversations now run through the unified session debug chain
// (session-debug-snapshots + session submit with agentDebug).

export type AgentConstructionSource =
  | {
      kind: 'native';
      version: 'native/v1';
      native: Record<string, never>;
    }
  | {
      kind: 'git';
      version: 'git/v2';
      git: {
        repositoryUrl: string;
        commitSha: string;
        subdirectory?: string;
        buildPlan?: {
          kind: 'dockerfile' | 'buildpacks';
          descriptorPath: string;
        };
        manifest?: AgentSpec;
      };
    }
  | {
      kind: 'oci';
      version: 'oci/v1';
      oci: {
        reference: string;
        inputReference?: string;
        /** Declared acquisition path; omission is treated as registry. */
        acquisition?: 'registry' | 'local-daemon' | 'docker-archive';
        registryAuthenticationRequired?: boolean;
        manifest?: AgentSpec;
        manifestDraftDigest?: string;
      };
    }
  | {
      kind: 'template';
      version: 'template/v1';
      template: {
        revisionDigest: string;
        spec: AgentSpec;
      };
    };

export interface StartAgentConstructionRequest {
  expectedDraftVersion: number;
  idempotencyKey: string;
  source: AgentConstructionSource;
}

export type ConstructionRunStatus =
  | 'accepted'
  | 'fetching'
  | 'parsing'
  | 'converting'
  | 'resolving_dependencies'
  | 'building_artifacts'
  | 'validating'
  | 'candidate_ready'
  | 'succeeded'
  | 'needs_resolution'
  | 'blocked'
  | 'cancelled'
  | 'failed_permanent';

export interface ConstructionResolutionItem {
  code: string;
  path: string;
  sourceElementId: string;
  message: string;
}

export interface ConstructionRun {
  id: string;
  agentId: string;
  sourceKind?: AgentConstructionSource['kind'];
  status: ConstructionRunStatus;
  candidateId?: string;
  diagnosticCodes: string[];
  resolutionItems: ConstructionResolutionItem[];
  version: number;
  createdAt: string;
  updatedAt: string;
  artifactInspection?: ArtifactInspectionReport;
  source?: {
    kind: AgentConstructionSource['kind'];
    version: string;
    oci?: {
      reference: string;
      inputReference?: string;
      acquisition: 'registry' | 'local-daemon' | 'docker-archive';
      registryAuthenticationRequired: boolean;
    };
  };
}

export interface ArtifactInspectionCheck {
  key: string;
  result: 'passed' | 'failed' | 'generated';
  outcome?:
    | 'passed'
    | 'evidence_generated'
    | 'policy_failed'
    | 'execution_failed'
    | 'precondition_failed'
    | 'not_applicable';
  reasonCode?: string;
  executor: string;
  evidenceDigest: string;
  findingCount: number;
  metricKind?: 'finding_count' | 'component_count' | 'artifact_count';
  metricValue?: number;
  summary: string;
}

export interface ArtifactInspectionReport {
  revisionDigest: string;
  artifactReference: string;
  artifactDigest: string;
  policyRevision: string;
  builderIdentity: string;
  createdAt: string;
  checks: ArtifactInspectionCheck[];
}

export type OCIStudioStageKey =
  'source' | 'preparation' | 'plugins' | 'validation' | 'activation' | 'operations';

export type OCIStudioStageStatus =
  'not_started' | 'running' | 'passed' | 'failed' | 'needs_resolution' | 'blocked';

export interface OCIStudioSourceReference {
  kind: string;
  id: string;
  digest?: string;
  revision?: string;
}

export interface OCIStudioStageProjection {
  key: OCIStudioStageKey;
  status: OCIStudioStageStatus;
  reasonCode: string;
  sources: OCIStudioSourceReference[];
}

export interface OCIStudioSnapshot {
  agentId: string;
  activeConstructionRunId?: string;
  candidateId?: string;
  version: string;
  stages: OCIStudioStageProjection[];
}

export type CandidateConfigurationDependencyKind =
  'plugin' | 'model' | 'skill' | 'agent' | 'artifact';

export interface CandidateConfigurationDependency {
  id: string;
  kind: CandidateConfigurationDependencyKind;
  revisionId: string;
  revisionDigest: string;
}

export interface CandidateConfigurationModel {
  dependencyId: string;
  modelId: string;
  catalogId: string;
  providerId: string;
  providerRouteId: string;
  ingressProtocol: string;
  upstreamProtocol: string;
  revisionDigest: string;
  routeRevisionDigest: string;
  policyDigest: string;
}

export interface CandidateConfigurationPlugin {
  dependencyId: string;
  bindingId: string;
  pluginKey: string;
  resolutionId: string;
  resolutionDigest: string;
  providerRevisionId: string;
  providerRevisionDigest: string;
  providerKind: 'platform' | 'package' | 'skill' | 'agent';
  providerProtocol: 'native' | 'http' | 'mcp' | 'agent';
  allowedOperations: string[];
}

export interface CandidateConfigurationTool {
  bindingId: string;
  pluginResolutionDigest: string;
  operations: string[];
}

export interface CandidateConfigurationResolution {
  id: string;
  agentId: string;
  candidateId: string;
  candidateDigest: string;
  artifactRevisionId: string;
  artifactRevisionDigest: string;
  closureDigest: string;
  dependencies: CandidateConfigurationDependency[];
  models: CandidateConfigurationModel[];
  plugins: CandidateConfigurationPlugin[];
  tools: CandidateConfigurationTool[];
  createdAt: string;
}

export interface ConstructionOutputChunk {
  sequence: number;
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface ConstructionOutputBatch {
  chunks: ConstructionOutputChunk[];
  cursor: number;
}

export interface BuildEnvironmentDiagnostics {
  healthy: boolean;
  chunks: ConstructionOutputChunk[];
}

export interface ValidationEvidence {
  id: string;
  agentId: string;
  candidateId: string;
  candidateDigest: string;
  suite: string;
  executor: string;
  environmentFingerprint: string;
  policyRevision: string;
  result: 'passed' | 'failed' | 'inconclusive';
  payloadDigest: string;
  evidenceDigest: string;
  reasonCodes: string[];
  findings: ValidationFinding[];
  expiresAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface ValidationFinding {
  code: string;
  path: string;
  nodeId: string;
  port: string;
  expressionPath: string;
  expected: string;
  actual: string;
  message: string;
}

export interface PackageProviderSelection {
  installationHandle: string;
  projectionDigest: string;
  componentKey: string;
  definitionRevisionDigest: string;
}

export type PluginProviderSelection =
  | {
      bindingId: string;
      providerRevisionId: string;
      package?: never;
    }
  | {
      bindingId: string;
      providerRevisionId?: never;
      package: PackageProviderSelection;
    };

export interface AgentPluginView extends Omit<AssetDisplayMetadata, 'description'> {
  cordisIdentity?: string;
  selectable?: boolean;
  installationHandle: string;
  packageKey: string;
  packageVersion: string;
  pluginKey: string;
  displayName: string;
  description: import('@keeco/contracts').AssetText;
  projectionDigest: string;
  policyReceiptDigest: string;
  componentKey: string;
  componentKind: 'builtin' | 'mcp_server' | 'http_toolset';
  definitionRevisionDigest: string;
  interfaceSchemaDigest: string;
  operations: string[];
  protocol: 'builtin' | 'mcp' | 'http';
}

export interface PluginResolution {
  id: string;
  agentId: string;
  candidateId: string;
  candidateDigest: string;
  dependencyId: string;
  bindingId: string;
  pluginDefinitionId: string;
  pluginKey: string;
  definitionRevisionDigest: string;
  providerRevisionId: string;
  providerRevisionDigest: string;
  providerKind: 'platform' | 'package' | 'skill' | 'agent';
  providerProtocol: 'native' | 'http' | 'mcp' | 'agent';
  sourceId: string;
  sourceRevisionId: string;
  sourceRevisionDigest: string;
  interfaceSchemaDigest: string;
  policyDigest: string;
  allowedOperations: string[];
  resolutionDigest: string;
  createdAt: string;
}

export interface AdmissionRequirement {
  suite: string;
  evidence?: ValidationEvidence;
  reasonCode?: string;
  waivedByWaiverId?: string;
}

export interface AdmissionWaiver {
  id: string;
  suite: string;
  reasonCode: string;
  expiresAt: string;
}

export interface AgentAdmissionStatus {
  candidateId: string;
  candidateDigest: string;
  requiredSuites: string[];
  requirements: AdmissionRequirement[];
  selectedEvidence: ValidationEvidence[];
  activeWaivers: AdmissionWaiver[];
  missingSuites: string[];
  reasonCodes: string[];
  admissible: boolean;
  evidenceSetDigest: string;
  waiverSetDigest: string;
}

export interface AgentAdmissionDecision {
  id: string;
  agentId: string;
  candidateId: string;
  candidateDigest: string;
  evidenceSetDigest: string;
  waiverSetDigest: string;
  policyRevision: string;
  outcome: 'approved' | 'denied' | 'revoked';
  reasonCodes: string[];
  decisionDigest: string;
  createdBy: string;
  createdAt: string;
}

export interface AgentAdmissionResult {
  decision: AgentAdmissionDecision;
  revision?: AgentRevision;
}

export interface AgentRevision {
  id: string;
  agentId: string;
  candidateId: string;
  decisionId: string;
  spec: AgentSpec;
  behaviorDigest: string;
}

/**
 * Identity and provenance of an admitted revision, without the canonical spec.
 * The release form needs to name a version, not to read it.
 */
export interface AgentRevisionSummary {
  id: string;
  agentId: string;
  candidateId: string;
  decisionId: string;
  behaviorDigest: string;
  createdBy: string;
  createdAt: string;
}

export type AgentReleaseChannel = 'stable' | 'beta' | 'canary';

/**
 * T7 release audience — WHO the release exists for. 'store' is the explicit
 * share/publish act; 'personal' is the private publish+install transaction
 * behind 用于会话 (never listed on any store surface).
 */
export type AgentReleaseAudience = 'personal' | 'store';

export interface AgentRelease {
  id: string;
  agentId: string;
  revisionId: string;
  revisionDigest: string;
  channel: AgentReleaseChannel;
  /** T7 lifecycle audience; always present in new responses.
   * Optional only for pre-upgrade servers. */
  audience?: AgentReleaseAudience;
  releaseNotes: import('@keeco/contracts').AssetText;
  rolloutConstraints: string[];
}

/** T7 用于会话 result: the private release plus the installation pin. */
export interface AgentPersonalUseActivation {
  release: AgentRelease;
  installation: {
    id: string;
    agentId: string;
    releaseId: string;
    status: 'installed' | 'uninstalled';
    version: number;
  };
}

export interface CreateAgentReleaseRequest {
  revisionId: string;
  channel: AgentReleaseChannel;
  releaseNotes: import('@keeco/contracts').AssetText;
  rolloutConstraints: string[];
  idempotencyKey: string;
}

export interface AgentReleaseRevocation {
  id: string;
  agentId: string;
  releaseId: string;
  reasonCode: string;
}

export interface InstallationConfigurationBinding {
  name: string;
  value?: string;
  secretRef?: string;
}

export interface InstallationOperatorConfigDeclaration {
  name: string;
  type: 'string' | 'number' | 'bool';
  required: boolean;
  default?: string;
  sensitive: boolean;
  changeImpact: 'reload' | 'restart';
}

export interface InstallationConfiguration {
  installationId: string;
  environmentId: string;
  generation: number;
  specDigest: string;
  configuration: InstallationConfigurationBinding[];
  schema: InstallationOperatorConfigDeclaration[];
  createdBy?: string;
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateInstallationConfigurationRequest {
  environmentId: string;
  expectedGeneration: number;
  configuration: InstallationConfigurationBinding[];
}

export const agentLifecycleApi = {
  getWorkflowSecurityMaterials: () =>
    apiGet<{ materials: WorkflowSecurityMaterial[] }>('/api/v1/workflow-materials/security'),
  listAgents: () => apiQuery<Agent[]>('/api/v1/agents'),
  listMcpTools: async () =>
    (await apiQuery<{ data: AgentPluginView[] }>('/api/v1/agents/mcp-tools')).data,
  listPlugins: async () => (await apiQuery<{ data: AgentPluginView[] }>('/api/v1/plugins')).data,
  listSelfPlugins: async () =>
    (await apiQuery<{ data: AgentPluginView[] }>('/api/self/v1/plugins')).data,
  createAgent: (body: {
    name: import('@keeco/contracts').AssetText;
    spec: AgentSpec;
    /** T1: initial binding/avatar ride inside the create trio — no follow-up bind. */
    boundWorkflowId?: string | null;
    avatarRef?: string | null;
  }) => apiCommand<Agent>('/api/v1/agents', body),
  getAgent: (agentId: string) =>
    apiQuery<Agent>('/api/v1/agents/detail', { query: { agentId: agentId } }),
  bindWorkflow: (agentId: string, workflowId: string) =>
    apiUpsert<Agent>(
      '/api/v1/agents/bound-workflow/upsert',
      {
        workflowId
      },
      { query: { agentId: agentId } }
    ),
  unbindWorkflow: (agentId: string) =>
    apiRemove<Agent>('/api/v1/agents/bound-workflow/delete', {
      query: { agentId: agentId }
    }),
  getDraft: (agentId: string) =>
    apiQuery<AgentDraft>('/api/v1/agents/draft', { query: { agentId: agentId } }),
  updateDraft: (
    agentId: string,
    body: {
      expectedVersion: number;
      spec: AgentSpec;
      /** T1 unified save: undefined leaves the field alone, null clears it. */
      boundWorkflowId?: string | null;
      avatarRef?: string | null;
    }
  ) =>
    apiUpdate<AgentDraft>('/api/v1/agents/draft/update', body, {
      query: { agentId: agentId }
    }),
  getEditorDocument: async (agentId: string) =>
    normalizeEditorDocument(
      await apiQuery<DraftEditorDocument>('/api/v1/agents/draft/editor-document', {
        query: { agentId: agentId }
      })
    ),
  updateEditorDocument: (
    agentId: string,
    body: { expectedVersion: number; document: EditorDocument }
  ) =>
    apiUpdate<DraftEditorDocument>('/api/v1/agents/draft/editor-document/update', body, {
      query: { agentId: agentId }
    }),
  getRuntimePackageDraft: async (agentId: string) =>
    (
      await apiQuery<{ data: SandboxRuntimePackageDraft }>('/api/v1/agents/runtime-package-draft', {
        query: { agentId: agentId }
      })
    ).data,
  updateRuntimePackageDraft: async (
    agentId: string,
    body: UpdateSandboxRuntimePackageDraftRequest
  ) =>
    (
      await apiUpsert<{ data: SandboxRuntimePackageDraft }>(
        '/api/v1/agents/runtime-package-draft/upsert',
        body,
        { query: { agentId: agentId } }
      )
    ).data,
  validateRuntimePackageDraft: async (agentId: string, manifest: SandboxPackageManifest) =>
    (
      await apiCommand<{ data: SandboxRuntimePackageDraftValidation }>(
        '/api/v1/agents/runtime-package-draft/validation',
        { manifest },
        { query: { agentId: agentId } }
      )
    ).data,
  compileRuntimePackageDraft: async (agentId: string, manifest: SandboxPackageManifest) =>
    (
      await apiCommand<{ data: RuntimePackageCompilation }>(
        '/api/v1/agents/runtime-package-draft/compilation',
        { manifest },
        { query: { agentId: agentId } }
      )
    ).data,
  inspectRuntimePackageImage: async (
    agentId: string,
    imageReference: string,
    credentials?: RuntimePackageImageRegistryCredentials
  ) =>
    (
      await apiCommand<{ data: SandboxRuntimePackageImageInspection }>(
        '/api/v1/agents/runtime-package-draft/image-inspection',
        {
          imageReference,
          ...(credentials ? { credentials } : {})
        },
        { query: { agentId: agentId } }
      )
    ).data,
  lookupRuntimePackageImageFiles: async (
    agentId: string,
    imageReference: string,
    query: string,
    source: 'local' | 'registry',
    credentials?: RuntimePackageImageRegistryCredentials
  ) =>
    (
      await apiCommand<{ data: SandboxRuntimePackageImageFile[] }>(
        '/api/v1/agents/runtime-package-draft/image-files',
        {
          imageReference,
          query,
          source,
          ...(credentials ? { credentials } : {})
        },
        { query: { agentId: agentId } }
      )
    ).data,
  listRuntimePackageImageFiles: async (
    agentId: string,
    imageReference: string,
    directory = '/',
    source: 'local' | 'registry' = 'registry',
    credentials?: RuntimePackageImageRegistryCredentials
  ): Promise<SandboxRuntimePackageImageFileInventory> => {
    const response = await apiCommand<{
      directory: string;
      data: SandboxRuntimePackageImageFileEntry[];
      truncated: boolean;
    }>(
      '/api/v1/agents/runtime-package-draft/image-file-inventory',
      {
        imageReference,
        directory,
        source,
        ...(credentials ? { credentials } : {})
      },
      { query: { agentId: agentId } }
    );
    return {
      directory: response.directory,
      entries: response.data,
      truncated: response.truncated
    };
  },
  resolveRuntimePackageImage: async (
    imageReference: string,
    credentials?: RuntimePackageImageRegistryCredentials
  ) =>
    (
      await apiCommand<{ data: SandboxRuntimePackageImageInspection }>(
        '/api/v1/runtime-package-images/inspection',
        {
          imageReference,
          ...(credentials ? { credentials } : {})
        }
      )
    ).data,
  resolveRuntimePackageImageStream: async (
    imageReference: string,
    onOutput: (text: string) => void,
    credentials?: RuntimePackageImageRegistryCredentials
  ): Promise<SandboxRuntimePackageImageInspection> => {
    const response = await apiResponse('/api/v1/runtime-package-images/inspection', {
      headers: { Accept: 'application/x-ndjson' },
      body: {
        imageReference,
        ...(credentials ? { credentials } : {})
      }
    });
    if (!response.ok || !response.body) {
      throw new Error((await response.text()) || `镜像解析失败 (${response.status})`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let inspection: SandboxRuntimePackageImageInspection | undefined;
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as {
          type: 'output' | 'result' | 'error';
          text?: string;
          message?: string;
          data?: SandboxRuntimePackageImageInspection;
        };
        if (event.type === 'output' && event.text) onOutput(event.text);
        if (event.type === 'error') throw new Error(event.message || '镜像解析失败');
        if (event.type === 'result' && event.data) inspection = event.data;
      }
      if (done) break;
    }
    if (!inspection) throw new Error('镜像解析流未返回结果');
    return inspection;
  },
  inspectRuntimePackageImageArchive: async (archive: File) => {
    const body = new FormData();
    body.append('archive', archive, archive.name);
    const response = await apiResponse('/api/v1/runtime-package-images/archive-inspection', {
      rawBody: body
    });
    if (!response.ok)
      throw new Error((await response.text()) || `镜像包解析失败 (${response.status})`);
    return ((await response.json()) as { data: SandboxRuntimePackageImageInspection }).data;
  },
  listRuntimePackageLocalImages: async () =>
    (
      await apiQuery<{
        data: Array<{ reference: string; imageId: string; sizeBytes: number; createdAt: string }>;
      }>('/api/v1/runtime-package-images/local-catalog')
    ).data,
  inspectRuntimePackageLocalImage: async (imageReference: string) =>
    (
      await apiCommand<{ data: SandboxRuntimePackageImageInspection }>(
        '/api/v1/runtime-package-images/local-inspection',
        { imageReference }
      )
    ).data,
  startConstruction: (agentId: string, body: StartAgentConstructionRequest) =>
    apiCommand<ConstructionRun>('/api/v1/agents/construction-runs', body, {
      query: { agentId: agentId }
    }),
  listConstructions: (
    agentId: string,
    sourceKind?: AgentConstructionSource['kind'],
    limit = 20
  ) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (sourceKind) query.set('sourceKind', sourceKind);
    return apiCommand<ConstructionRun[]>('/api/v1/agents/construction-runs/list', undefined, {
      query: { ...Object.fromEntries(query), agentId }
    });
  },
  getConstruction: (agentId: string, runId: string) =>
    apiQuery<ConstructionRun>('/api/v1/agents/construction-runs/detail', {
      query: { agentId: agentId, runId: runId }
    }),
  getOCIStudioSnapshot: (agentId: string) =>
    apiCommand<OCIStudioSnapshot>('/api/v1/agents/oci-studio-snapshot', undefined, {
      query: { agentId: agentId }
    }),
  getCandidateConfiguration: (agentId: string, candidateId: string) =>
    apiCommand<CandidateConfigurationResolution>(
      '/api/v1/agents/candidates/configuration-resolution/detail',
      undefined,
      { query: { agentId: agentId, candidateId: candidateId } }
    ),
  resolveCandidateConfiguration: (agentId: string, candidateId: string) =>
    apiCommand<CandidateConfigurationResolution>(
      '/api/v1/agents/candidates/configuration-resolution',
      {},
      { query: { agentId: agentId, candidateId: candidateId } }
    ),
  getConstructionOutput: (agentId: string, runId: string, after = 0) =>
    apiQuery<ConstructionOutputBatch>('/api/v1/agents/construction-runs/output', {
      query: { agentId, runId, after }
    }),
  diagnoseBuildEnvironment: () =>
    apiCommand<BuildEnvironmentDiagnostics>('/api/v1/build-environment/diagnostics', {}),
  listEvidence: (agentId: string, candidateId: string) =>
    apiQuery<ValidationEvidence[]>('/api/v1/agents/candidates/evidence', {
      query: { agentId: agentId, candidateId: candidateId }
    }),
  resolveCandidatePlugins: (
    agentId: string,
    candidateId: string,
    selections: PluginProviderSelection[]
  ) =>
    apiCommand<PluginResolution[]>(
      '/api/v1/agents/candidates/plugin-resolutions',
      { selections },
      { query: { agentId: agentId, candidateId: candidateId } }
    ),
  startValidation: (agentId: string, candidateId: string) =>
    apiCommand<ValidationEvidence[]>(
      '/api/v1/agents/candidates/validations',
      {},
      { query: { agentId: agentId, candidateId: candidateId } }
    ),
  getAdmissionStatus: (agentId: string, candidateId: string) =>
    apiQuery<AgentAdmissionStatus>('/api/v1/agents/candidates/admission', {
      query: { agentId: agentId, candidateId: candidateId }
    }),
  requestAdmission: (agentId: string, candidateId: string) =>
    apiCommand<AgentAdmissionResult>(
      '/api/v1/agents/candidates/admission-decisions',
      {},
      { query: { agentId: agentId, candidateId: candidateId } }
    ),
  listRevisions: (agentId: string) =>
    apiQuery<AgentRevisionSummary[]>('/api/v1/agents/revisions', {
      query: { agentId: agentId }
    }),
  getRevision: (agentId: string, revisionDigest: string) =>
    apiQuery<AgentRevision>('/api/v1/agents/revisions/detail', {
      query: { agentId: agentId, revisionDigest: revisionDigest }
    }),
  listReleases: (agentId: string) =>
    apiQuery<AgentRelease[]>('/api/v1/agents/releases', {
      query: { agentId: agentId }
    }),
  createRelease: (agentId: string, body: CreateAgentReleaseRequest) =>
    apiCommand<AgentRelease>('/api/v1/agents/releases', body, {
      query: { agentId: agentId }
    }),
  installRelease: (agentId: string, releaseId: string) =>
    apiCommand<{ id: string; agentId: string; releaseId: string }>('/api/v1/agent-installations', {
      agentId,
      releaseId
    }),
  /**
   * T7 用于会话 / 更新使用配置: mint the caller's OWN private (audience
   * 'personal') release from an admitted revision and pin the installation to
   * it — one action, no store listing. Re-running with the same revision
   * replays; a new revision moves the pin for future submissions.
   */
  activatePersonalUse: (agentId: string, revisionId: string) =>
    apiCommand<AgentPersonalUseActivation>('/api/v1/agents/personal-use-activation', {
      agentId,
      revisionId
    }),
  /**
   * T7 instant A2A deactivation: the runtime exposure switch. Disabling takes
   * effect on the next card listing / read-card / submit; in-flight runs keep
   * their sealed bindings.
   */
  setAgentA2AEnabled: (agentId: string, enabled: boolean) =>
    apiCommand<{ agentId: string; a2aEnabled: boolean }>('/api/v1/agents/a2a-settings', {
      agentId,
      enabled
    }),
  revokeRelease: (
    agentId: string,
    releaseId: string,
    body: { reasonCode: string; idempotencyKey: string }
  ) =>
    apiCommand<AgentReleaseRevocation>('/api/v1/agents/releases/revocations', body, {
      query: { agentId: agentId, releaseId: releaseId }
    }),
  getInstallationConfiguration: (installationId: string, environmentId = 'production') =>
    apiQuery<InstallationConfiguration>('/api/v1/agent-installations/configuration', {
      query: { environmentId, installationId: installationId }
    }),
  updateInstallationConfiguration: (
    installationId: string,
    body: UpdateInstallationConfigurationRequest
  ) =>
    apiUpsert<InstallationConfiguration>('/api/v1/agent-installations/configuration/upsert', body, {
      query: { installationId: installationId }
    })
};

function normalizeEditorDocument(editor: DraftEditorDocument): DraftEditorDocument {
  const document = editor.document;
  return {
    ...editor,
    document: {
      ...document,
      nodeViews: Array.isArray(document.nodeViews) ? document.nodeViews : [],
      collapsedGroupIds: Array.isArray(document.collapsedGroupIds)
        ? document.collapsedGroupIds
        : [],
      nodeGroups: Array.isArray(document.nodeGroups)
        ? document.nodeGroups.filter(
            (group): group is AuthorizationGroup =>
              Boolean(group) &&
              group.kind === 'ucp_dap_authorization' &&
              typeof group.id === 'string' &&
              Array.isArray(group.nodeIds) &&
              typeof group.entryNodeId === 'string' &&
              typeof group.exitNodeId === 'string' &&
              typeof group.x === 'number' &&
              typeof group.y === 'number'
          )
        : [],
      selectedElementIds: Array.isArray(document.selectedElementIds)
        ? document.selectedElementIds
        : []
    }
  };
}
