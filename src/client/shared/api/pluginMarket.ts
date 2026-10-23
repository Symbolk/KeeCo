import type { AssetDisplayMetadata } from '../assetLocalization';
import { apiCommand, apiGet } from './client';
import { ApiError, apiProblemCode } from './errors';

export type PluginOfferSource = 'system' | 'plugin' | 'managed' | 'remote';
export type PluginAvailability = 'available' | 'unavailable' | 'degraded' | 'unknown';
export type PluginAssemblyClass = 'structural' | 'execution_extension';
export type PluginSelectionMode = 'inherit' | 'explicit' | 'disabled';
export type PluginSubjectKind = 'agent' | 'workflow';
export type PluginOfferContract =
  | 'cordis.service'
  | 'harness.model.v1'
  | 'harness.planner.v1'
  | 'harness.agent.v1'
  | 'harness.tool.v1'
  | 'harness.skill.v1'
  | 'harness.memory.v1'
  | 'harness.knowledge.v1'
  | 'harness.workflow.v1'
  | 'harness.sandbox.v1'
  | 'harness.artifact.v1'
  | 'harness.loop.v1'
  | 'harness.orchestrator.v1'
  | 'harness.compaction.v1'
  | 'harness.contextbudget.v1'
  | 'harness.evaluation.v1'
  | 'harness.interaction.v1'
  | 'harness.presentation.v1'
  | 'harness.channel.v1';

export interface ExactOfferRef {
  offerId: string;
  revisionId: string;
  digest: string;
}

export interface ExactPolicyRef {
  policyId: string;
  revisionId: string;
  digest: string;
}

export interface ExactSelectionRef {
  selectionId: string;
  revisionId: string;
  digest: string;
}

export interface SourceSnapshotRef {
  revisionId: string;
  digest: string;
}

export interface PluginSubjectRef {
  kind: PluginSubjectKind;
  id: string;
}

export interface PluginOfferDisplay extends Omit<AssetDisplayMetadata, 'name' | 'summary'> {
  name: string;
  summary: string;
  providerName: string;
  icon: string;
  abilities: string[];
  labels: Record<string, string>;
}

export interface PluginAvailabilityEvidence {
  offer: ExactOfferRef;
  status: PluginAvailability;
  sourceRevisionId: string;
  sourceRevisionDigest: string;
  observedAt: string;
  reasonCode: string;
  observationDigest: string;
}

export interface PluginCatalogItem {
  enterpriseProvided?: boolean;
  display: PluginOfferDisplay;
  latestKnown: ExactOfferRef;
  source: PluginOfferSource;
  contract: PluginOfferContract;
  assemblyClass: PluginAssemblyClass;
  availability?: PluginAvailabilityEvidence;
  createdAt: string;
}

export interface PluginCatalogPage {
  items: PluginCatalogItem[];
  nextCursor: string;
}

export interface PluginSpecDocument {
  id: string;
  file: string;
  kind: 'schema' | 'example' | 'index';
  schemaVersion: string;
  title: string;
  document?: unknown;
}

export interface PluginSpecCatalog {
  schemaVersion: string;
  documents: PluginSpecDocument[];
}

export interface EnterpriseCatalogPage {
  items: import('../pluginMarket/display').PluginDisplayDocument[];
  nextCursor?: string;
}

export interface EnterpriseCatalogEntryLookup {
  onlineConfigurationKey?: string;
  documentationFiles?: import('@keeco/contracts').PluginDocumentationFile[];
  found: boolean;
  document?: import('../pluginMarket/display').PluginDisplayDocument;
}

export interface CommunitySearchPage {
  items: import('../pluginMarket/display').PluginDisplayDocument[];
  sourceStatus: 'ok' | 'unconfigured' | 'unavailable' | 'disabled' | 'partial';
  nextCursor?: string;
  sources?: string[];
  sourceResults?: { sourceId: string; status: 'ok' | 'unavailable' }[];
}

export interface PluginSourcePolicy {
  sourceId: string;
  enabled: boolean;
  revision: number;
  updatedBy?: string;
  updatedAt?: string;
}

export interface PluginSourcesPage {
  items: PluginSourcePolicy[];
}

export interface ImportPluginReleaseRequest {
  release?: unknown;
  sourceId?: string;
  expectedDigest?: string;
  signature?: unknown;
  sourceNamespace?: string;
  releaseId?: string;
  admit?: boolean;
}

export interface PluginHubIntent {
  sourceId: string;
  releaseId: string;
  expectedDigest: string;
  sourceStatus: CommunitySearchPage['sourceStatus'];
}

export interface ImportPluginReleaseResult {
  requestId: string;
  releaseDigest: string;
  decision: 'submitted' | 'approved' | 'rejected';
}

export interface PluginInstallPreviewRequest {
  sourceNamespace: string;
  packageKey: string;
  releaseDigest: string;
  scopeKind?: string;
  scopeId?: string;
}

export interface PluginInstallPlan {
  planRef: string;
  planDigest: string;
  releaseDigest: string;
  expiresAt: string;
  blockers: string[];
  lockDigest: string;
  dependencyLocks: PluginDependencyLock[];
}

export interface PluginDependencyLock {
  kind: 'plugin' | 'skill' | 'agent' | 'workflow';
  sourceNamespace: string;
  key: string;
  version?: string;
  revision: string;
  admissionDigest?: string;
  listingRevision?: number;
  installOrder?: number;
}

export interface PluginInstallAcceptance {
  installationHandle?: string;
  operationHandle: string;
  planRef: string;
  planDigest: string;
  releaseDigest: string;
  state:
    | 'queued'
    | 'running'
    | 'waiting_input'
    | 'succeeded'
    | 'failed'
    | 'cancel_requested'
    | 'cancelled';
  currentStep: string;
}

export interface BindRemoteRequest {
  operationHandle: string;
  endpoint: string;
}

export interface PluginRemoteBinding {
  operationHandle: string;
  bindingHandle: string;
  releaseDigest: string;
  previousReleaseDigest?: string;
  protocol: 'http' | 'mcp';
  observedState: 'waiting_configuration' | 'bound' | 'failed' | 'drained';
  health: 'unknown' | 'healthy' | 'unhealthy';
  state: PluginInstallAcceptance['state'];
  currentStep: string;
}

export interface PluginRemoteDeployment {
  operationHandle: string;
  bindingHandle: string;
  releaseDigest: string;
  previousReleaseDigest?: string;
  protocol: 'http' | 'mcp';
  endpointHost: string;
  observedState: PluginRemoteBinding['observedState'];
  health: PluginRemoteBinding['health'];
  updatedAt?: string;
}

export interface PluginContribution {
  id: string;
  kind: 'tool' | 'context' | 'event' | 'surface';
  tool?: {
    operation: string;
    inputSchemaDigest: string;
    outputSchemaDigest: string;
    effect: 'read' | 'write' | 'delete' | 'execute' | 'external';
    concurrency: 'exclusive' | 'parallel';
    timeoutSeconds: number;
    presentation: { kind: string; pendingTitle: string; succeededTitle: string };
  };
  context?: { key: string; disclosure: 'catalog' | 'on_demand' | 'result'; contentDigest: string };
  event?: {
    name: string;
    mode: 'control' | 'observe';
    failureMode: 'closed' | 'warn';
    payloadSchemaDigest: string;
  };
  surface?: { kind: 'card' | 'form' | 'table' | 'link' | 'artifact'; schemaDigest: string };
}

export interface PluginOfferRevision {
  schemaVersion: string;
  ref: ExactOfferRef;
  source: PluginOfferSource;
  visibility: { scope: 'global' | 'tenant' | 'user'; tenantId?: string; userId?: string };
  contract: PluginOfferContract;
  assemblyClass: PluginAssemblyClass;
  display: PluginOfferDisplay;
  interface: {
    protocol: 'builtin' | 'http' | 'mcp';
    interfaceSchemaDigest: string;
    allowedOperations: string[];
  };
  binding?: {
    bindingId: string;
    authority: { kind: string; scopeId: string; grantId: string };
    resourceRef: string;
    sourceRevisionId: string;
    sourceRevisionDigest: string;
    configurationDigest: string;
    permissionProfileRef: string;
    pluginInstallationRef?: string;
    pluginProjectionDigest?: string;
  };
  provider?: {
    authorityKind: string;
    scopeId: string;
    id: string;
    revisionId: string;
    revisionDigest: string;
  };
  runtimeProvider?: {
    installationHandle: string;
    projectionDigest: string;
    componentKey: string;
    definitionRevisionDigest: string;
    policyReceiptDigest: string;
    pluginKey: string;
  };
  contributions: PluginContribution[];
  dependencies: ExactOfferRef[];
}

export interface PluginOfferDetail {
  enterpriseProvided?: boolean;
  offer: PluginOfferRevision;
  availability?: PluginAvailabilityEvidence;
  createdAt: string;
}

export interface PluginSlotPolicy {
  slotId: string;
  contract: PluginOfferContract;
  assemblyClass: PluginAssemblyClass;
  requirements?: PluginSlotContract;
  minSelections: number;
  maxSelections: number;
  defaults: ExactOfferRef[];
  runtimeAttachable: boolean;
}

export interface PluginSlotContract {
  contract: PluginOfferContract;
  assemblyClass: PluginAssemblyClass;
  interfaceSchemaDigest: string;
  requiredOperations: string[];
  scope: 'platform' | 'tenant' | 'definition' | 'execution';
  phase: string;
  authority: 'provide' | 'observe' | 'control' | 'render';
  composition: 'select' | 'chain' | 'first' | 'waterfall' | 'broadcast';
  failurePolicy: 'closed' | 'warn' | 'degrade';
}

export interface PluginSelectionTarget {
  slotId: string;
  offer: ExactOfferRef;
}

export interface PluginPolicyRevision {
  schemaVersion: string;
  ref: ExactPolicyRef;
  consumerKind: PluginSubjectKind;
  slots: PluginSlotPolicy[];
  conflictRules: Array<{
    ruleId: string;
    left: PluginSelectionTarget;
    right: PluginSelectionTarget;
  }>;
  dependencyRules: Array<{
    ruleId: string;
    selected: PluginSelectionTarget;
    requires: PluginSelectionTarget;
    autoSelect: boolean;
  }>;
}

export interface PluginSlotIntent {
  slotId: string;
  mode: PluginSelectionMode;
  offers: ExactOfferRef[];
}

export interface PluginSelectionRequest {
  subject: PluginSubjectRef;
  policy: ExactPolicyRef;
  slots: PluginSlotIntent[];
  expectedSubjectVersion?: number;
}

export interface ResolvedPluginSelection {
  schemaVersion: string;
  ref: ExactSelectionRef;
  subject: PluginSubjectRef;
  policy: ExactPolicyRef;
  sourceSnapshot: SourceSnapshotRef;
  slots: Array<{
    slotId: string;
    mode: PluginSelectionMode;
    selections: Array<{
      offer: ExactOfferRef;
      reason: 'default' | 'explicit' | 'dependency';
      availability: PluginAvailabilityEvidence;
    }>;
  }>;
}

export interface PluginSubjectBinding {
  selection: ExactSelectionRef;
  generation: number;
  updatedAt: string;
}

export interface PluginSelectionDetail {
  selection: ResolvedPluginSelection;
  binding?: PluginSubjectBinding;
}

export interface PluginSelectionPreview {
  selection: ResolvedPluginSelection;
  snapshot: SourceSnapshotRef;
}

export interface PluginSelectionPublication {
  selection: ExactSelectionRef;
  policy: ExactPolicyRef;
  sourceSnapshot: SourceSnapshotRef;
  binding: PluginSubjectBinding;
  createdRevision: boolean;
  replay: boolean;
  currentlyBound: boolean;
}

export interface PluginViolation {
  code: string;
  slotId?: string;
  ruleId?: string;
  offerRef?: ExactOfferRef;
  message: string;
}

export interface PluginCompositionPreview {
  selection: ExactSelectionRef;
  policy: ExactPolicyRef;
  sourceSnapshot: SourceSnapshotRef;
  compositionDigest: string;
  runtime:
    | { state: 'not_prepared'; publicationId: null; reason: string }
    | { state: 'ready'; publicationId: string; reason?: never };
}

export interface PluginCatalogFilters {
  source?: PluginOfferSource;
  contract?: PluginOfferContract;
  availability?: PluginAvailability;
  pageSize?: number;
  cursor?: string;
}

export type PluginInstallationScopeKind = 'tenant' | 'workspace' | 'user';
export type PluginActivationStatus = 'inactive' | 'active' | 'unavailable' | 'revoked';
export type PluginLifecycleOperationState =
  'running' | 'waiting_input' | 'succeeded' | 'failed' | 'cancelled';

export interface PluginInstallationScope {
  kind: PluginInstallationScopeKind;
  tenantHandle: string;
  workspaceHandle?: string;
  userHandle?: string;
}

export type PluginImplementationProtocol = 'resource' | 'http' | 'mcp' | 'sandbox';

export interface PluginActivationPlugin {
  key: string;
  contract: PluginOfferContract;
  operations: string[];
  implementation: PluginImplementationProtocol;
  policy: {
    defaultApproval: string;
    operations: Array<{ operation: string; enabled: boolean; approval: string }>;
  };
}

export interface PluginActivationView {
  status: PluginActivationStatus;
  operationHandle?: string;
  leaseHandle?: string;
  recordDigest?: string;
  recordedState?: string;
  issuedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  revocationReason?: string;
  unavailableReason?: string;
  unavailableDependency?: string;
  plugins: PluginActivationPlugin[];
}

export interface InstalledPluginPackage extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  onlineConfigurationKey?: string;
  documentationFiles?: import('@keeco/contracts').PluginDocumentationFile[];
  managedBy?: 'composition' | 'cordis-native';
  native?: {
    installationId: string;
    packageId: string;
    controlVersion: number;
    desiredState: string;
    entryId: string;
  };
  cordisDocument?: import('../pluginMarket/display').PluginDisplayDocument;
  installationHandle: string;
  operationHandle: string;
  scope: PluginInstallationScope;
  installationState: string;
  pluginKey: string;
  pluginVersion: string;
  name: string;
  description?: string;
  displayName: string;
  category?: string;
  brandColor?: string;
  developer: { name: string; websiteUrl?: string };
  pluginCount: number;
  manifest: Record<string, unknown>;
  manifestDigest: string;
  dataNamespaces?: Array<Record<string, unknown>>;
  evidence: { releaseHandle: string; installationControlDigest?: string; [key: string]: unknown };
  activation: PluginActivationView;
  createdBy: string;
  createdAt: string;
}

export interface InstalledPluginPackageList {
  data: InstalledPluginPackage[];
}

export interface InstallPluginRequest {
  releaseHandle?: string;
  planRef?: string;
  planDigest?: string;
  scope: { kind: PluginInstallationScopeKind; workspaceHandle?: string };
}

export interface ActivatePluginRequest {
  installationHandle: string;
  /** Zero or omitted means enabled until explicitly revoked. */
  requestedLeaseSeconds?: number;
}

export interface RevokePluginActivationRequest {
  leaseHandle: string;
  expectedRecordDigest: string;
  reason: string;
}

export interface PluginLifecycleOperation {
  operationHandle: string;
  installationHandle: string;
  leaseHandle?: string;
  releaseHandle?: string;
  scope?: PluginInstallationScope;
  state: PluginLifecycleOperationState;
  currentStep: string;
  progress: number;
  reused: boolean;
  retryable: boolean;
  attemptCount: number;
  failure?: { code: string; at: string };
  evidence: Record<string, unknown>;
  recordDigest?: string;
  executionState?: 'pending' | 'running' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface PluginActivationLeaseControl {
  leaseHandle: string;
  operationHandle: string;
  installationHandle: string;
  state: string;
  reused: boolean;
  controlVersion: number;
  recordDigest: string;
  issuedAt: string;
  expiresAt?: string;
  revokedAt?: string;
  revocationReason?: string;
}

export type PluginConfigurationScope = 'tenant' | 'user';
export type PluginConfigurationStatus =
  'unconfigured' | 'checking' | 'active' | 'invalid' | 'disabled';
export type PluginConfigurationSource = 'none' | 'tenant' | 'user' | 'mixed';

export interface PluginConfigurationSchemaProperty {
  type: 'string' | 'integer' | 'number' | 'boolean';
  title?: string;
  description?: string;
  format?: string;
  writeOnly?: boolean;
  enum?: Array<string | number>;
  default?: string | number | boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
}

export interface PluginConfigurationSchema {
  type: 'object';
  title?: string;
  description?: string;
  required?: string[];
  properties: Record<string, PluginConfigurationSchemaProperty>;
  additionalProperties?: false;
}

export interface PluginConfigurationBinding {
  field: string;
  target: 'connection' | 'endpoint' | 'model' | 'timeout' | 'feature';
  connection?: string;
  modelSlot?: string;
}

export interface PluginConfigurationRecord {
  values?: Record<string, unknown>;
  present: boolean;
  scope: PluginConfigurationScope;
  status: PluginConfigurationStatus;
  controlVersion: number;
  brokerRevision?: string;
  configurationDigest?: string;
  configuredFields: string[];
}

export interface EffectivePluginConfiguration {
  values?: Record<string, unknown>;
  source: PluginConfigurationSource;
  resolutionDigest: string;
  configuredFields: string[];
  overrideFields: string[];
  inheritedFields: string[];
}

export interface PluginConfigurationView {
  configurationScope?: 'tenant';
  applyOutcome?: 'applied' | 'pending' | 'restart-required';
  valuesAvailable?: boolean;
  installationHandle: string;
  packageKey: string;
  pluginKey: string;
  schemaDigest: string;
  schema: PluginConfigurationSchema;
  bindings: PluginConfigurationBinding[];
  configuration: PluginConfigurationRecord;
  effective: EffectivePluginConfiguration;
}

export interface PluginConfigurationValidation {
  status: Exclude<PluginConfigurationStatus, 'unconfigured'>;
  configurationDigest: string;
  configuredFields: string[];
}

export interface PluginConfigurationTarget {
  scope: 'tenant' | 'self';
  tenantId?: string;
  installationHandle?: string;
  packageKey?: string;
  pluginKey: string;
}

export interface PluginConfigurationWrite {
  values: Record<string, unknown>;
  expectedControlVersion: number;
  idempotencyKey: string;
}

function configurationQuery(target: PluginConfigurationTarget) {
  return target.scope === 'self' && !target.installationHandle
    ? { packageKey: target.packageKey, pluginKey: target.pluginKey }
    : { installationHandle: target.installationHandle, pluginKey: target.pluginKey };
}

function configurationBase(target: PluginConfigurationTarget) {
  return target.scope === 'self'
    ? '/api/self/v1/plugin/configurations'
    : '/api/v1/plugin-market/configurations';
}

export const pluginConfigurationsApi = {
  get(target: PluginConfigurationTarget, signal?: AbortSignal) {
    return apiGet<PluginConfigurationView>(configurationBase(target), {
      query: configurationQuery(target),
      signal
    });
  },
  validate(
    target: PluginConfigurationTarget,
    values: Record<string, unknown>,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return apiCommand<PluginConfigurationValidation>(
      `${configurationBase(target)}/validate`,
      { values },
      {
        query: configurationQuery(target),
        headers: { 'Idempotency-Key': idempotencyKey },
        signal
      }
    );
  },
  upsert(target: PluginConfigurationTarget, write: PluginConfigurationWrite, signal?: AbortSignal) {
    return apiCommand<PluginConfigurationView>(
      configurationBase(target),
      { values: write.values, expectedControlVersion: write.expectedControlVersion },
      {
        query: configurationQuery(target),
        headers: { 'Idempotency-Key': write.idempotencyKey },
        signal
      }
    );
  },
  disable(
    target: PluginConfigurationTarget,
    expectedControlVersion: number,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return apiCommand<PluginConfigurationView>(
      `${configurationBase(target)}/disable`,
      { expectedControlVersion },
      {
        query: configurationQuery(target),
        headers: { 'Idempotency-Key': idempotencyKey },
        signal
      }
    );
  },
  delete(
    target: PluginConfigurationTarget,
    expectedControlVersion: number,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return apiCommand<PluginConfigurationView>(
      `${configurationBase(target)}/delete`,
      { expectedControlVersion },
      {
        query: configurationQuery(target),
        headers: { 'Idempotency-Key': idempotencyKey },
        signal
      }
    );
  }
};

function refQuery(reference: ExactOfferRef | ExactPolicyRef | ExactSelectionRef) {
  return { ...reference };
}

export const pluginMarketApi = {
  listInstallablePlugins(signal?: AbortSignal) {
    return apiGet<{
      data: Array<{ releaseHandle: string; packageKey: string; name: string; description: string }>;
    }>('/api/v1/plugin-market/installable', { signal });
  },
  listPackages(limit = 50, signal?: AbortSignal) {
    return apiGet<InstalledPluginPackageList>('/api/v1/plugin-market/packages', {
      query: { limit },
      signal
    });
  },
  getPackage(installationHandle: string, signal?: AbortSignal) {
    return apiGet<InstalledPluginPackage>('/api/v1/plugin-market/packages/detail', {
      query: { installationHandle },
      signal
    });
  },
  installPackage(request: InstallPluginRequest, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<PluginLifecycleOperation>('/api/v1/plugin-market/installations', request, {
      headers: { 'Idempotency-Key': idempotencyKey },
      signal
    });
  },
  retireInstallation(
    installationHandle: string,
    expectedControlDigest: string,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return apiCommand<{
      installationHandle: string;
      operationHandle: string;
      retiredAt: string;
      reused: boolean;
    }>(
      '/api/v1/plugin-market/installations/retirements',
      { installationHandle, expectedControlDigest },
      { headers: { 'Idempotency-Key': idempotencyKey }, signal }
    );
  },
  getInstallationOperation(operationHandle: string, signal?: AbortSignal) {
    return apiGet<PluginLifecycleOperation>(
      '/api/v1/plugin-market/installations/operations/detail',
      { query: { operationHandle }, signal }
    );
  },
  controlInstallationOperation(
    action: 'retry' | 'cancel',
    operationHandle: string,
    expectedRecordDigest: string,
    signal?: AbortSignal
  ) {
    return apiCommand<PluginLifecycleOperation>(
      `/api/v1/plugin-market/installations/operations/${action}`,
      { operationHandle, expectedRecordDigest },
      { signal }
    );
  },
  getInstallationEvents(operationHandle: string, after = 0, signal?: AbortSignal) {
    return apiGet<{
      events: Array<{
        sequence: number;
        kind: string;
        stage?: string;
        status?: string;
        recordDigest?: string;
        fence?: number;
        occurredAt: string;
      }>;
      nextCursor: number;
    }>('/api/v1/plugin-market/installations/operations/events', {
      query: { operationHandle, after },
      signal
    });
  },
  activatePackage(request: ActivatePluginRequest, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<PluginLifecycleOperation>('/api/v1/plugin-market/activations', request, {
      headers: { 'Idempotency-Key': idempotencyKey },
      signal
    });
  },
  getActivationOperation(operationHandle: string, signal?: AbortSignal) {
    return apiGet<PluginLifecycleOperation>('/api/v1/plugin-market/activations/operations/detail', {
      query: { operationHandle },
      signal
    });
  },
  revokeActivation(request: RevokePluginActivationRequest, signal?: AbortSignal) {
    return apiCommand<PluginActivationLeaseControl>(
      '/api/v1/plugin-market/activations/revocations',
      request,
      { signal }
    );
  },
  listOffers(filters: PluginCatalogFilters = {}, signal?: AbortSignal) {
    return apiGet<PluginCatalogPage>('/api/v1/plugin-market/offers', {
      query: {
        source: filters.source,
        contract: filters.contract,
        availability: filters.availability,
        pageSize: filters.pageSize,
        cursor: filters.cursor
      },
      signal
    });
  },
  getOffer(reference: ExactOfferRef, signal?: AbortSignal) {
    return apiGet<PluginOfferDetail>('/api/v1/plugin-market/offers/detail', {
      query: refQuery(reference),
      signal
    });
  },
  getPolicy(subject: PluginSubjectRef, reference?: ExactPolicyRef, signal?: AbortSignal) {
    return apiGet<PluginPolicyRevision>('/api/v1/plugin-market/policies/detail', {
      query: {
        subjectKind: subject.kind,
        subjectId: subject.id,
        ...(reference ? refQuery(reference) : {})
      },
      signal
    });
  },
  getSelection(subject: PluginSubjectRef, reference?: ExactSelectionRef, signal?: AbortSignal) {
    return apiGet<PluginSelectionDetail>('/api/v1/plugin-market/selections/detail', {
      query: {
        subjectKind: subject.kind,
        subjectId: subject.id,
        ...(reference ? refQuery(reference) : {})
      },
      signal
    });
  },
  previewSelection(request: PluginSelectionRequest, signal?: AbortSignal) {
    return apiCommand<PluginSelectionPreview>('/api/v1/plugin-market/selections/preview', request, {
      signal
    });
  },
  publishSelection(request: PluginSelectionRequest, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<PluginSelectionPublication>('/api/v1/plugin-market/selections', request, {
      headers: { 'Idempotency-Key': idempotencyKey },
      signal
    });
  },
  previewComposition(
    subject: PluginSubjectRef,
    selection: ExactSelectionRef,
    signal?: AbortSignal
  ) {
    return apiCommand<PluginCompositionPreview>(
      '/api/v1/plugin-market/compositions/preview',
      { subject, selection },
      { signal }
    );
  },
  listContracts(signal?: AbortSignal) {
    return apiGet<PluginSpecCatalog>('/api/v1/plugin-market/contracts', { signal });
  },
  getContract(id: string, signal?: AbortSignal) {
    return apiGet<PluginSpecDocument>('/api/v1/plugin-market/contracts/detail', {
      query: { id },
      signal
    });
  },
  listEnterpriseCatalog(query: { cursor?: string; pageSize?: number } = {}, signal?: AbortSignal) {
    return apiGet<EnterpriseCatalogPage>('/api/v1/plugin-market/catalog', {
      query: {
        cursor: query.cursor || undefined,
        pageSize: query.pageSize
      },
      signal
    });
  },
  resolveHubIntent(
    query: { sourceId: string; releaseId: string; digest: string },
    signal?: AbortSignal
  ) {
    return apiGet<PluginHubIntent>('/api/v1/plugin-market/hub-intents', {
      query,
      signal
    });
  },
  searchCommunity(query = '', signal?: AbortSignal, cursor?: string, sourceId?: string) {
    return apiGet<CommunitySearchPage>('/api/v1/plugin-market/community/search', {
      query: { q: query || undefined, cursor, sourceId },
      signal
    });
  },
  findEnterpriseCatalogEntry(sourceNamespace: string, packageKey: string, signal?: AbortSignal) {
    return apiGet<EnterpriseCatalogEntryLookup>('/api/v1/plugin-market/catalog/entry', {
      query: { sourceNamespace, packageKey },
      signal
    });
  },
  findStandardPackageRevision(packageKey: string, packageId: string, signal?: AbortSignal) {
    return apiGet<EnterpriseCatalogEntryLookup>('/api/v1/plugin-market/catalog/entry', {
      query: { sourceNamespace: 'agent-plugins', packageKey, packageId },
      signal
    });
  },
  listPluginSources(signal?: AbortSignal) {
    return apiGet<PluginSourcesPage>('/api/v1/plugin-market/sources', { signal });
  },
  putPluginSourcePolicy(
    request: { sourceId: string; enabled: boolean; expectedRevision: number },
    signal?: AbortSignal
  ) {
    return apiCommand<PluginSourcePolicy>('/api/v1/plugin-market/sources/policy', request, {
      signal
    });
  },
  importRelease(request: ImportPluginReleaseRequest, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<ImportPluginReleaseResult>('/api/v1/plugin-market/imports', request, {
      headers: { 'Idempotency-Key': idempotencyKey },
      signal
    });
  },
  importBundle(file: File, admit: boolean, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<ImportPluginReleaseResult>(
      '/api/v1/plugin-market/bundle-imports',
      undefined,
      {
        rawBody: file,
        query: { admit },
        headers: {
          'Content-Type': 'application/vnd.tlaic.plugin-bundle+zip',
          'Idempotency-Key': idempotencyKey
        },
        signal
      }
    );
  },
  previewInstall(request: PluginInstallPreviewRequest, signal?: AbortSignal) {
    return apiCommand<PluginInstallPlan>('/api/v1/plugin-market/install-previews', request, {
      signal
    });
  },
  installFromPlan(request: InstallPluginRequest, idempotencyKey: string, signal?: AbortSignal) {
    return apiCommand<PluginInstallAcceptance>('/api/v1/plugin-market/installations', request, {
      headers: { 'Idempotency-Key': idempotencyKey },
      signal
    });
  },
  bindRemote(request: BindRemoteRequest, signal?: AbortSignal) {
    return apiCommand<PluginRemoteBinding>('/api/v1/plugin-market/remote-bindings', request, {
      signal
    });
  },
  listRemoteDeployments(signal?: AbortSignal) {
    return apiGet<{ items: PluginRemoteDeployment[] }>('/api/v1/plugin-market/remote-deployments', {
      signal
    });
  },
  observeRemote(operationHandle: string, signal?: AbortSignal) {
    return apiCommand<PluginRemoteBinding>(
      '/api/v1/plugin-market/remote-deployments/observe',
      { operationHandle },
      { signal }
    );
  },
  uninstallRemote(operationHandle: string, signal?: AbortSignal) {
    return apiCommand<PluginRemoteBinding>(
      '/api/v1/plugin-market/uninstalls',
      { operationHandle },
      { signal }
    );
  },
  previewChange(
    request: {
      operationHandle: string;
      releaseDigest: string;
      scopeKind?: string;
      scopeId?: string;
    },
    signal?: AbortSignal
  ) {
    return apiCommand<PluginInstallPlan>('/api/v1/plugin-market/change-previews', request, {
      signal
    });
  },
  previewRollback(
    request: { operationHandle: string; scopeKind?: string; scopeId?: string },
    signal?: AbortSignal
  ) {
    return apiCommand<PluginInstallPlan>('/api/v1/plugin-market/rollback-previews', request, {
      signal
    });
  }
};

export type PluginMarketFailureKind =
  | 'version_conflict'
  | 'selection_rejected'
  | 'permission_denied'
  | 'unavailable'
  | 'not_found'
  | 'invalid'
  | 'unknown';

export interface PluginMarketFailure {
  kind: PluginMarketFailureKind;
  message: string;
  violations: PluginViolation[];
  retryable: boolean;
}

export function pluginMarketFailure(error: unknown): PluginMarketFailure {
  if (!(error instanceof ApiError)) {
    return {
      kind: 'unknown',
      message: '插件请求失败，请稍后重试。',
      violations: [],
      retryable: true
    };
  }
  const code = apiProblemCode(error);
  const violations = problemViolations(error.body);
  if (error.status === 409) {
    return { kind: 'version_conflict', message: error.message, violations, retryable: false };
  }
  if (error.status === 422 || code === 'plugin_selection_rejected') {
    return { kind: 'selection_rejected', message: error.message, violations, retryable: false };
  }
  if (error.status === 401) {
    return {
      kind: 'permission_denied',
      message: '登录状态已失效，请重新登录。',
      violations,
      retryable: false
    };
  }
  if (error.status === 403) {
    return {
      kind: 'permission_denied',
      message: '当前账号没有执行此操作的权限。',
      violations,
      retryable: false
    };
  }
  if (error.status === 404) {
    return {
      kind: 'not_found',
      message: '请求的插件不存在或已下架。',
      violations,
      retryable: false
    };
  }
  if (error.status === 0) {
    return {
      kind: 'unavailable',
      message: '无法连接插件服务，请检查网络后重试。',
      violations,
      retryable: true
    };
  }
  if (error.status === 503 || error.status === 504) {
    return {
      kind: 'unavailable',
      message: '插件服务暂时不可用，请稍后重试。',
      violations,
      retryable: true
    };
  }
  if (error.status === 400 || error.status === 413) {
    return { kind: 'invalid', message: error.message, violations, retryable: false };
  }
  if (error.status >= 500) {
    return {
      kind: 'unknown',
      message: '插件服务处理异常，请稍后重试。',
      violations,
      retryable: true
    };
  }
  return {
    kind: 'unknown',
    message: '插件请求失败，请稍后重试。',
    violations,
    retryable: false
  };
}

function problemViolations(body: unknown): PluginViolation[] {
  if (!body || typeof body !== 'object') return [];
  const values = (body as Record<string, unknown>).violations;
  if (!Array.isArray(values)) return [];
  return values.flatMap((value): PluginViolation[] => {
    if (!value || typeof value !== 'object') return [];
    const item = value as Record<string, unknown>;
    if (typeof item.code !== 'string' || typeof item.message !== 'string') return [];
    const offerRef = exactOfferRefFromUnknown(item.offerRef);
    return [
      {
        code: item.code,
        message: item.message,
        ...(typeof item.slotId === 'string' ? { slotId: item.slotId } : {}),
        ...(typeof item.ruleId === 'string' ? { ruleId: item.ruleId } : {}),
        ...(offerRef ? { offerRef } : {})
      }
    ];
  });
}

function exactOfferRefFromUnknown(value: unknown): ExactOfferRef | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const ref = value as Record<string, unknown>;
  if (
    typeof ref.offerId !== 'string' ||
    typeof ref.revisionId !== 'string' ||
    typeof ref.digest !== 'string'
  ) {
    return undefined;
  }
  return { offerId: ref.offerId, revisionId: ref.revisionId, digest: ref.digest };
}
