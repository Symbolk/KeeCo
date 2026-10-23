import type { AssetDisplayMetadata } from '../assetLocalization';
import type { AssetLocalization } from '@keeco/contracts';
import type { AgentReleaseChannel } from './agentLifecycle';
/**
 * Wire DTOs — exact JSON shapes returned by the Go handlers. Platform-owned
 * APIs use lowerCamelCase. Third-party compatibility contracts (OpenAI,
 * Anthropic, Gemini, DingTalk, and OpenClaw) keep their upstream field casing
 * inside their dedicated adapters.
 *
 * List endpoints are wrapped `{"data": [...]}` (ListResponse<T>); single
 * resources are returned bare.
 */
import type { RoleCode } from '../domain';

export type PlatformJsonPrimitive = string | number | boolean | null;
export type PlatformJsonValue = PlatformJsonPrimitive | PlatformJsonObject | PlatformJsonValue[];
export interface PlatformJsonObject {
  [key: string]: PlatformJsonValue | undefined;
}

export interface PlatformJsonSchema extends PlatformJsonObject {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null' | string;
  title?: string;
  description?: string;
  properties?: Record<string, PlatformJsonSchema>;
  required?: string[];
  items?: PlatformJsonSchema;
  enum?: PlatformJsonPrimitive[];
  format?: string;
  default?: PlatformJsonValue;
  additionalProperties?: boolean | PlatformJsonSchema;
}

export interface AgentLaunchQuery extends PlatformJsonObject {
  id?: string;
}

export interface AgentVisibilityPolicy extends PlatformJsonObject {
  scope: 'tenant' | 'team' | 'private' | 'user' | string;
  mode?: 'allowlist' | string;
  userIds?: string[];
}

export interface AgentRuntimePolicy extends PlatformJsonObject {
  runtimeProfile?: string;
}

export interface AgentLaunchPolicy extends PlatformJsonObject {
  launchMode?: string;
}

export interface AgentPluginPolicy extends PlatformJsonObject {
  required?: string[];
  optional?: string[];
  future?: string[];
  requiredModels?: string[];
}

export interface AgentConfig extends PlatformJsonObject {
  gatewayPath?: string;
  contextFile?: string;
  internalRoute?: string;
  createdFrom?: string;
  createdAt?: string;
  installSource?: string;
}

export interface AgentArtifactRef extends PlatformJsonObject {
  image?: string;
  internalRoute?: string;
  exposePort?: number;
  healthProbePath?: string;
  stableRoute?: string;
  productId?: string;
  productName?: string;
}

export interface AgentEventDetails extends PlatformJsonObject {
  generation?: number;
  reason?: string;
  status?: string;
}

export interface AgentLaunchContext extends PlatformJsonObject {
  targetKind: 'installation';
  installationId: string;
  agentId: string;
  environmentId: string;
  deploymentRevisionId: string;
  deploymentRevisionDigest: string;
  runtimeRevisionId: string;
  runtimeRevisionDigest: string;
  executionMode: 'sandbox' | 'platform' | 'external';
  runtimeSessionId: string;
  conversationId: string;
  triggerId: string;
  triggerKind: 'conversation' | 'http' | 'manual';
}

/** Model parameter overrides accepted by governed runtime requests. */
export type ModelParameterMap = Record<string, PlatformJsonValue>;

export interface RuntimeEventPayload extends PlatformJsonObject {
  generation?: number;
  strategy?: string;
}

export interface GatewayTraceAttributes extends PlatformJsonObject {
  providerId?: string;
  modelId?: string;
  retryCount?: number;
}

export interface GatewayRoutingAttempt extends PlatformJsonObject {
  order?: number;
  attempt?: number;
  phase?: string;
  ingressProtocol?: string;
  upstreamProtocol?: string;
  strategy?: string;
  outcome?: string;
  reason?: string;
  channel?: string;
  routeId?: string;
  providerId?: string;
  protocolMode?: string;
  forwarded?: boolean;
  replaySafe?: boolean;
}

export interface GatewayRouteDecision extends PlatformJsonObject {
  gatewayRevision?: string;
  gatewayInstance?: string;
  providerId?: string;
  routeId?: string;
  reason?: string;
  modelId?: string;
  ingressProtocol?: string;
  upstreamProtocol?: string;
  strategy?: string;
  protocolMode?: string;
  requestedProtocol?: string;
  routingAttempts?: GatewayRoutingAttempt[];
  /** @deprecated Prefer routingAttempts; retained for legacy trace payloads. */
  attempts?: GatewayRoutingAttempt[];
}

/** Snapshot of a third-party protocol body; its nested field casing is upstream-owned. */
export type ExternalProtocolSnapshot = PlatformJsonValue;

export interface UsageExportFilters {
  from: string;
  to: string;
  month?: string;
  userId?: string;
  teamId?: string;
  instanceId?: string;
  modelCatalogId?: string;
  providerId?: string;
  applicationId?: string;
  appKind?: string;
  operation?: string;
  statusCode?: number;
}

export interface UsageRecalculationResult extends PlatformJsonObject {
  repricedEvents?: number;
  month?: string;
  tenantRows?: number;
  teamRows?: number;
  userRows?: number;
}

/** Raw third-party exchange-rate response retained for diagnostics. */
export type ExchangeRateRawPayload = ExternalProtocolSnapshot;

export interface QuotaActionDetail extends PlatformJsonObject {
  month?: string;
  reason?: string;
  acknowledged?: boolean;
  ticket?: string;
}

export interface ObservabilityActionPayload extends PlatformJsonObject {
  rootCause?: string;
  conclusion?: string;
  evidenceLink?: string;
  prevention?: string;
}

export interface OpsPayload extends PlatformJsonObject {
  action?: string;
  reason?: string;
  acknowledged?: boolean;
  reasonRequired?: boolean;
  audited?: boolean;
  requestPayload?: ObservabilityActionPayload;
}

export interface AuditPayload extends PlatformJsonObject {
  status?: string;
  errorCode?: string;
  subjectType?: string;
  subjectId?: string;
  resourceType?: string;
  resourceId?: string;
}

export interface ListResponse<T, P = PaginationMeta> {
  data: T[];
  pagination?: P;
  total?: number;
  hasMore?: boolean;
}

export interface PaginationMeta {
  current: number;
  pageSize: number;
  total: number;
}

export interface TableQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
}

export type GlobalTagStatus = 'active' | 'disabled';
export type GlobalTagType =
  | 'general'
  | 'official'
  | 'hot'
  | 'feature'
  | 'model'
  | 'agent'
  | 'context'
  | 'billing'
  | 'source'
  | 'custom'
  | string;

export interface GlobalTagView {
  id: string;
  label: string;
  iconKey: string;
  avatarUrl: string;
  badge: string;
  colorTheme: string;
  colorHex: string;
  type: GlobalTagType;
  description: string;
  status: GlobalTagStatus;
  sortOrder: number;
  usageCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateGlobalTagRequest {
  label: import('@keeco/contracts').LocalizedText;
  iconKey?: string;
  avatarUrl?: string;
  badge?: string;
  colorTheme?: string;
  colorHex?: string;
  type?: GlobalTagType;
  description?: import('@keeco/contracts').LocalizedText;
  status?: GlobalTagStatus;
  sortOrder?: number;
}

export type UpdateGlobalTagRequest = Partial<CreateGlobalTagRequest>;

// ---- Auth ----

export interface LoginRequest {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface LoginResponse {
  accountId?: string;
  bindingRequired?: boolean;
  flowToken?: string;
  // The session token is delivered via an HttpOnly Set-Cookie header, not in
  // the JSON body, so it is not exfiltrable by XSS. This interface therefore
  // carries no token field.
  passwordChangeRequired?: boolean;
  tenantId?: string;
  activeSurface?: LoginSurface;
  requiresSelection?: boolean;
  candidates?: LoginCandidate[];
}

export type LoginSurface = 'platform' | 'admin' | 'app';

export interface ActivateLoginRequest {
  tenantId?: string;
  surface: LoginSurface;
}

export interface DingTalkAuthConfigResponse {
  enabled: boolean;
}

export interface DingTalkCallbackRequest {
  authCode: string;
  rememberMe?: boolean;
}

export interface FeishuAuthConfigResponse {
  enabled: boolean;
}

export interface FeishuCallbackRequest {
  authCode: string;
  state?: string;
  rememberMe?: boolean;
}

export interface ExternalIdentityBinding {
  id: string;
  tenantId: string;
  userId: string;
  provider: 'saml' | 'oidc' | 'ldap' | 'wecom' | 'feishu' | 'dingtalk' | 'wechat' | 'telegram';
  openId: string;
  unionId?: string;
  emailSnapshot?: string;
  displayNameSnapshot?: string;
  boundAt: string;
  updatedAt: string;
}

export interface ExternalIdentityListResponse {
  items: ExternalIdentityBinding[];
}

export type HostOAuthProvider = 'feishu' | 'dingtalk' | 'wecom';

export interface PublicSocialProvider {
  id: 'feishu' | 'dingtalk' | 'wecom';
  ready: boolean;
}

export interface PublicLoginConfig {
  hostId: string;
  hostname: string;
  displayName: string;
  passwordEnabled: boolean;
  emailOtpEnabled: boolean;
  feishuEnabled: boolean;
  feishuReady: boolean;
  dingtalkEnabled: boolean;
  dingtalkReady: boolean;
  wecomEnabled: boolean;
  wecomReady: boolean;
  socialProviders?: PublicSocialProvider[];
}

/** Alias used by login UI hooks. */
export type LoginConfig = PublicLoginConfig;

export interface LoginHost {
  id: string;
  hostname: string;
  displayName: string;
  isDefault: boolean;
  passwordEnabled: boolean;
  emailOtpEnabled: boolean;
  feishuEnabled: boolean;
  dingtalkEnabled: boolean;
  wecomEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpFromAddress: string;
  smtpFromName: string;
  smtpUseTls: boolean;
  hasSmtpPassword: boolean;
  smtpPasswordPreview?: string;
  feishuOAuthReady: boolean;
  dingtalkOAuthReady: boolean;
  wecomOAuthReady: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateLoginHostRequest {
  hostname: string;
  displayName: string;
  isDefault: boolean;
  passwordEnabled: boolean;
  emailOtpEnabled: boolean;
  feishuEnabled: boolean;
  dingtalkEnabled: boolean;
  wecomEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpPassword?: string;
  smtpFromAddress: string;
  smtpFromName: string;
  smtpUseTls: boolean;
}

export type CreateLoginHostRequest = UpdateLoginHostRequest;

export interface PlatformEnterpriseOAuthSettings {
  hostId?: string;
  provider: HostOAuthProvider;
  enabled: boolean;
  clientId?: string;
  redirectUri?: string;
  scope?: string;
  authUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  extraConfig?: Record<string, string>;
  hasClientSecret: boolean;
  clientSecretPreview?: string;
  hasEventVerificationToken?: boolean;
  eventVerificationTokenPreview?: string;
  hasEventEncryptKey?: boolean;
  eventEncryptKeyPreview?: string;
  messagingEnabled?: boolean;
  messagingReady?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdatePlatformEnterpriseOAuthRequest {
  enabled: boolean;
  clientId?: string;
  clientSecret?: string;
  eventVerificationToken?: string;
  eventEncryptKey?: string;
  messagingEnabled?: boolean;
  redirectUri?: string;
  scope?: string;
  authUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  extraConfig?: Record<string, string>;
}

/** Host-scoped platform OAuth settings (feishu | dingtalk | wecom). */
export type HostOAuthSettings = PlatformEnterpriseOAuthSettings;
export type UpdateHostOAuthRequest = UpdatePlatformEnterpriseOAuthRequest;

export interface EmailOTPSendRequest {
  email: string;
}

export interface EmailOTPVerifyRequest {
  email: string;
  code: string;
  rememberMe?: boolean;
}

export interface EmailOTPVerifyResponse {
  requiresSelection: boolean;
  candidates: LoginCandidate[];
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordResponse {
  passwordChangeRequired: false;
}

/** One workspace an email+password can sign into (cross-tenant login lookup). */
export interface LoginCandidate {
  tenantId: string;
  tenantName: string;
  role: string;
  surface: LoginSurface;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ForgotPasswordResponse {
  status: 'accepted';
}

export interface MeResponse {
  productSurface?: 'application' | 'web';
  unavailableFeatures?: string[];
  accountId?: string;
  id: string;
  tenantId?: string;
  email: string;
  displayName: string;
  status: string;
  roles: RoleCode[];
  passwordChangeRequired?: boolean;
}

/** Account-owned identities; authority is resolved separately by the backend. */
export interface AccountWorkContext {
  id: string;
  tenantId: string;
  name: string;
  kind: 'personal' | 'organization' | 'team' | 'platform';
  state: 'active' | 'invited' | 'suspended' | 'left';
  requiresEnterpriseAuthentication: boolean;
  teams?: { id: string; name: string }[];
}

export interface AccountContextsResponse {
  accountId: string;
  contexts: AccountWorkContext[];
}

export type GatewayAPIKeyPurpose = 'general' | 'coding_agent';
export type GatewayAPIKeyAppKind = 'api_key' | 'coding_agent';
export type GatewayAPIKeyStatus = 'active' | 'revoked';

export interface GatewayAPIKeyView {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  purpose: GatewayAPIKeyPurpose;
  appKind: GatewayAPIKeyAppKind;
  tokenPreview: string;
  /** Full token for the owning user when recoverable ciphertext exists. */
  token?: string;
  status: GatewayAPIKeyStatus;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateGatewayAPIKeyRequest {
  name: string;
  purpose: GatewayAPIKeyPurpose;
  expiresAt?: string | null;
}

export interface CreateGatewayAPIKeyResponse extends GatewayAPIKeyView {
  token: string;
}

// ---- Agent catalog and grants ----

export type AgentVisibilityScope = 'tenant' | 'private' | 'users';
export type AgentGrantStatus = 'enabled' | 'disabled' | 'suspended';
/** @deprecated Use AgentGrantStatus. */
export type AgentInstallationStatus = AgentGrantStatus;
export type AgentReleaseStatus = 'published' | 'revoked';
// Release channels use the same vocabulary as agent authoring.
export type AgentExperienceSurfaceKind =
  'chat' | 'workspace' | 'api' | 'files' | 'terminal' | 'logs' | 'metrics';

export interface AgentGrantVisibilityPolicy {
  scope: AgentVisibilityScope;
  userIds: string[];
}

export interface AgentExperienceSurface {
  id: string;
  kind: AgentExperienceSurfaceKind;
  title: string;
  serviceName: string;
  path: string;
}

export interface AgentReleaseProjection extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  releaseId: string;
  agentId: string;
  revisionId: string;
  revisionDigest: string;
  key: string;
  name: string;
  description: string;
  tags: string[];
  channel: AgentReleaseChannel;
  plugins: string[];
  surfaces: AgentExperienceSurface[];
  sandbox: boolean;
  status: AgentReleaseStatus;
  publishedAt: string;
}

export interface AgentGrant {
  grantId: string;
  tenantId: string;
  agentId: string;
  currentReleaseId: string;
  ownerUserId: string;
  displayName: string;
  status: AgentGrantStatus;
  visibility: AgentGrantVisibilityPolicy;
  pinned: boolean;
  grantedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AvailableAgentGrant {
  grant: AgentGrant;
  release: AgentReleaseProjection;
}

export interface CreateAgentGrantRequest {
  displayName?: string;
  visibility: AgentGrantVisibilityPolicy;
  pinned?: boolean;
}

export interface UpdateAgentGrantRequest {
  status?: AgentGrantStatus;
  displayName?: string;
  visibility?: AgentGrantVisibilityPolicy;
  pinned?: boolean;
}

export interface UpgradeAgentGrantRequest {
  releaseId: string;
}

export type SandboxPackageEnvironmentSource =
  'literal' | 'systemService' | 'managedProjection' | 'modelEgress';
export type SandboxPackageServiceProtocol = 'http' | 'tcp';
export type SandboxPackageProbeKind = 'http' | 'tcp' | 'websocket';
export type SandboxPackageStorageClass =
  'persistent' | 'managedProjection' | 'secretProjection' | 'ephemeral';
export type SandboxPackageStorageWriter = 'workload' | 'platform' | 'none';
export type SandboxPackageInitializationKind =
  'ensureDirectories' | 'copyIfAbsent' | 'managedProjection' | 'dataMigration';
export type SandboxPackageOperatorConfigType = 'string' | 'number' | 'bool';
export type SandboxPackageConfigurationStrategy = 'merge' | 'replace';
export type SandboxPackageConfigurationImpact = 'reload' | 'restart';
export type SandboxPackageStopSignal = 'SIGTERM' | 'SIGINT';

export interface SandboxPackageRuntimeIdentity {
  uid: number;
  gid: number;
}

export interface SandboxPackageProbe {
  kind?: SandboxPackageProbeKind;
  path?: string;
  timeoutSeconds?: number;
}

export interface SandboxPackageEnvironmentVariable {
  name: string;
  source: SandboxPackageEnvironmentSource;
  value?: string;
  binding?: string;
}

export interface SandboxPackageServiceSpec {
  name: string;
  protocol: SandboxPackageServiceProtocol;
  containerPort: number;
  primary: boolean;
  required: boolean;
  webSocket: boolean;
  readiness?: SandboxPackageProbe;
  liveness?: SandboxPackageProbe;
  transport?: SandboxPackageProbe;
}

export interface SandboxPackageStorageSlotSpec {
  slot: string;
  class: SandboxPackageStorageClass;
  mountPath: string;
  owner: SandboxPackageRuntimeIdentity;
  /** POSIX permission bits as a number, e.g. 0o750 === 488. */
  mode: number;
  writer: SandboxPackageStorageWriter;
  capacityMB?: number;
  readOnly?: boolean;
  atomicWriteRequired?: boolean;
}

export interface SandboxPackageInitializationAction {
  id: string;
  kind: SandboxPackageInitializationKind;
  sourcePath?: string;
  targetPaths: string[];
  revision: string;
}

export interface SandboxPackageModelEgressSpec {
  protocols?: string[];
  bindingProfile?: string;
  recommendedDefault?: string;
  recommendedModels?: string[];
}

export interface SandboxPackageOperatorConfigItem {
  name: string;
  type: SandboxPackageOperatorConfigType;
  required: boolean;
  default?: string;
  sensitive: boolean;
  changeImpact: SandboxPackageConfigurationImpact;
}

export interface SandboxPackageConfigProjectionMapping {
  source: string;
  pointer: string;
  merge?: '' | 'replace' | 'append-by-key';
}

export interface SandboxPackageConfigProjectionTarget {
  /** Operator-facing name for this image-declared receiving file. */
  name?: string;
  /** Platform data categories assembled into this file. */
  contentTypes?: Array<'environment' | 'mcp' | 'plugin' | 'skill' | 'hook'>;
  targetPath: string;
  format: 'json';
  strategy: SandboxPackageConfigurationStrategy;
  mappings: SandboxPackageConfigProjectionMapping[];
}

export type SandboxPackageInjectedFileSource = 'paste' | 'upload' | 'image';

/** Whole-file injection: path + content with `{{ .Values.* }}` placeholders. */
export interface SandboxPackageInjectedFile {
  path: string;
  content: string;
  source?: SandboxPackageInjectedFileSource;
}

export interface SandboxPackageConfigurationSpec {
  strategy: SandboxPackageConfigurationStrategy;
  /** Rejected unless true. */
  atomicWrite: boolean;
  changeImpact: SandboxPackageConfigurationImpact;
  sensitiveFields?: string[];
}

export interface SandboxPackageLifecycleSpec {
  stopSignal: SandboxPackageStopSignal;
  startupGraceSeconds: number;
  stopDeadlineSeconds: number;
  /** All three are rejected unless true. */
  preserveDataOnRestart: boolean;
  preserveDataOnReplace: boolean;
  preserveDataOnRollback: boolean;
}

export interface SandboxPackageResourceRequirements {
  cpuUnits: number;
  memoryMB: number;
  pidsLimit: number;
  ephemeralStorageMB: number;
  shmSizeMB?: number;
  openFilesSoftLimit?: number;
  openFilesHardLimit?: number;
}

export interface SandboxPackageSecurityRequirements {
  runAs: SandboxPackageRuntimeIdentity;
  bootstrap?: SandboxPackageRuntimeIdentity;
  dropBeforeWorkload?: boolean;
  /** Rejected unless true. */
  noNewPrivileges: boolean;
  readOnlyRootFS?: boolean;
  /** Must contain ALL. */
  capabilityDrop: string[];
  capabilityAdd?: string[];
  seccompProfile: string;
  userNamespace?: boolean;
  additionalGroups?: number[];
}

export interface SandboxPackageCompatibility {
  minPlatformVersion: string;
  maxPlatformVersion?: string;
  dataSchemaVersion: string;
}

export interface SandboxPackageEnvironmentTarget {
  key: string;
  os: 'linux';
  architecture: 'amd64' | 'arm64';
  runtimeAPI: string;
  cgroupMode: 'v1' | 'v2' | 'any';
  dnsRequired?: boolean;
  timezone?: string;
  locale?: string;
  filesystemFeatures?: string[];
}

export interface SandboxPackageEnhancedSurface {
  serviceName: string;
  path: string;
}

export interface SandboxPackageEnhancedCapabilities {
  internalGateway?: SandboxPackageEnhancedSurface;
  runtimeInfo?: SandboxPackageEnhancedSurface;
  revisionAck?: SandboxPackageEnhancedSurface;
  applicationControl?: SandboxPackageEnhancedSurface;
}

export interface SandboxPackageProcessSpec {
  useImageDefaults: boolean;
  /** Required when useImageDefaults is false; rejected when it is true. */
  entrypoint?: string[];
  arguments?: string[];
  workingDirectory?: string;
  environment?: SandboxPackageEnvironmentVariable[];
}

export interface SandboxPackageImageSpec {
  /** Only an immutable `repo@sha256:<64 hex>` reference is admissible. */
  ref: string;
}

export interface SandboxPackageManifestMetadata extends Omit<AssetLocalization, 'description'> {
  key: string;
  version: string;
  displayName?: string;
  description?: import('@keeco/contracts').AssetText;
}

export interface SandboxPackageManifestSpec {
  image: SandboxPackageImageSpec;
  process: SandboxPackageProcessSpec;
  services: SandboxPackageServiceSpec[];
  storage?: SandboxPackageStorageSlotSpec[];
  initialization?: SandboxPackageInitializationAction[];
  modelEgress?: SandboxPackageModelEgressSpec;
  configuration: SandboxPackageConfigurationSpec;
  operatorConfig?: SandboxPackageOperatorConfigItem[];
  configProjection?: SandboxPackageConfigProjectionTarget[];
  injectedFiles?: SandboxPackageInjectedFile[];
  lifecycle: SandboxPackageLifecycleSpec;
  resources: SandboxPackageResourceRequirements;
  security: SandboxPackageSecurityRequirements;
  compatibility: SandboxPackageCompatibility;
  environments: SandboxPackageEnvironmentTarget[];
  enhanced?: SandboxPackageEnhancedCapabilities;
}

/** The `deploy/sandbox/packages/*.yaml` contract as canonical JSON. */
export interface SandboxPackageManifest {
  apiVersion: 'sandbox.tlaic.io/v1alpha1';
  kind: 'AgentRuntimePackage';
  metadata: SandboxPackageManifestMetadata;
  spec: SandboxPackageManifestSpec;
}

export interface SandboxRuntimePackageDraft {
  agentId: string;
  packageKey: string;
  manifest: SandboxPackageManifest;
  digest: string;
  /** 0 means no draft row exists yet and the baseline package is being shown. */
  version: number;
  source: 'draft' | 'package';
}

export interface SandboxRuntimePackageDraftIssue {
  code: string;
  /** JSON Pointer into the manifest, e.g. `/spec/services/1/name`. */
  path: string;
  message: string;
}

export interface SandboxRuntimePackageDraftValidation {
  valid: boolean;
  digest: string;
  canonicalJson: string;
  issues: SandboxRuntimePackageDraftIssue[];
}

export type RuntimePackageDeploymentTarget = 'docker' | 'kubernetes';

export interface RuntimePackageCompiledOutput {
  target: RuntimePackageDeploymentTarget;
  format: 'yaml';
  content: string;
  valid: boolean;
  executable: boolean;
  reasonCode?: string;
}

export interface RuntimePackageCompatibilityNotice {
  target: RuntimePackageDeploymentTarget;
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export interface RuntimePackageCompilation {
  digest: string;
  compiler: string;
  outputs: RuntimePackageCompiledOutput[];
  compatibility: RuntimePackageCompatibilityNotice[];
}

export interface SandboxRuntimePackageImageFile {
  path: string;
  content: string;
}

export interface SandboxRuntimePackageImageFileEntry {
  path: string;
  name: string;
  kind: 'directory' | 'file';
  sizeBytes: number;
  editable: boolean;
}

export interface SandboxRuntimePackageImageFileInventory {
  directory: string;
  entries: SandboxRuntimePackageImageFileEntry[];
  truncated: boolean;
}

export interface SandboxRuntimePackageImageInspection {
  requestedReference: string;
  resolvedImageRef: string;
  digest: string;
  architecture: string;
  os: string;
  metadata: {
    manifestMediaType: string;
    manifestSizeBytes: number;
    artifactType: string;
    config: {
      digest: string;
      mediaType: string;
      sizeBytes: number;
    };
    layers: Array<{
      position: number;
      digest: string;
      mediaType: string;
      sizeBytes: number;
    }>;
    compressedLayerSizeBytes: number;
    totalDescriptorSizeBytes: number;
    labelCount: number;
    annotationCount: number;
    historyEntryCount: number;
    createdAt: string;
    author: string;
    variant: string;
    osVersion: string;
  };
  config: {
    exposedPorts: string[];
    env: string[];
    entrypoint: string[];
    cmd: string[];
    workingDir: string;
    user: string;
    stopSignal: string;
    volumes: string[];
    labels: Record<string, string>;
  };
  suggestions: {
    image: { ref: string };
    process: {
      entrypoint: string[];
      arguments: string[];
      workingDirectory: string;
      environment: Array<{ name: string; source: string; value: string }>;
    };
    services: Array<{ name: string; protocol: string; containerPort: number }>;
    lifecycle: { stopSignal: string };
    environments: Array<{ key: string; os: string; architecture: string }>;
  };
}

export interface UpdateSandboxRuntimePackageDraftRequest {
  expectedVersion: number;
  manifest: SandboxPackageManifest;
}

export interface InstallSandboxAgentPackageRequest {
  /** Existing Docker AgentHub authoring identity to publish. */
  agentId: string;
  /** Applies a saved manifest draft as a new artifact revision. */
  manifestDraftDigest: string;
  artifactReference?: string;
  displayName?: string;
  pinned?: boolean;
}

export interface InstallSandboxAgentPackageResult {
  packageKey: string;
  agentId: string;
  releaseId: string;
  grantId: string;
  grant: AgentGrant;
  replayed: boolean;
  artifactReference: string;
}

/** @deprecated Use AgentGrant. */
export type TenantAgentInstallation = AgentGrant;
/** @deprecated Use AvailableAgentGrant. */
export type AvailableAgentInstallation = AvailableAgentGrant;
/** @deprecated Use CreateAgentGrantRequest. */
export type CreateTenantInstallationRequest = CreateAgentGrantRequest;
/** @deprecated Use UpdateAgentGrantRequest. */
export type UpdateTenantInstallationRequest = UpdateAgentGrantRequest;

export interface AgentCatalogView extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  conversation?: import('@keeco/contracts').ConversationSpec;
  enterpriseProvided?: boolean;
  id: string;
  tenantId?: string;
  tenantAgentId?: string;
  agentDefinitionId?: string;
  agentReleaseId?: string;
  key?: string;
  name: string;
  subtitle: string;
  description: string;
  systemPrompt?: string;
  plugin: string;
  department: string;
  tags: string[];
  listTags: string[];
  tagRefs?: GlobalTagView[];
  listTagRefs?: GlobalTagView[];
  icon: string;
  accent: string;
  rating: number;
  usageCount: number;
  launchMode?: string;
  launchRoute: string;
  launchQuery: AgentLaunchQuery;
  status: string;
  tenantStatus?: string;
  source?: string;
  driverKind?: string;
  publisher?: string;
  avatarUrl?: string;
  config?: AgentConfig;
  ownerUserId?: string;
  visibilityPolicy?: AgentVisibilityPolicy;
  releaseVersion?: string;
  runtimeProvider?: string;
  runtimeClass?: string;
  runtimeProfile?: string;
  plugins?: string[];
  optionalPlugins?: string[];
  availablePlugins?: string[];
  availableSkills?: string[];
  isNew?: boolean;
  isHot?: boolean;
  isRecommended?: boolean;
  isBeta?: boolean;
  lastUsedAt?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TenantAgentAdminView extends AgentCatalogView {
  visibilityPolicy: AgentVisibilityPolicy;
  runtimePolicy: AgentRuntimePolicy;
  launchPolicy: AgentLaunchPolicy;
  pluginPolicy: AgentPluginPolicy;
  config: AgentConfig;
  pinned: boolean;
}

export interface TenantSkillView extends Omit<AssetDisplayMetadata, 'name' | 'description'> {
  enterpriseProvided?: boolean;
  id: string;
  tenantId: string;
  name: string;
  description: string;
  status: 'active' | 'archived';
  catalogSource?: 'tenant' | 'platform';
  latestRevisionId?: string;
  latestRevisionNumber: number;
  latestRevisionDigest?: string;
  /** Executable publication pin, distinct from the skill manifest digest. */
  latestPublicationDigest?: string;
  latestRevisionStatus?: 'ready' | 'needs_resolution';
  latestRevisionRevoked: boolean;
  /** Stable tenant-unique activation key. Skills only; empty for legacy rows. */
  key?: string;
  providerRevisionId?: string;
  operations?: string[];
  createdAt: string;
  updatedAt: string;
}

/** Agent Plugins skill component and its actual KeeCo publication state. */
export interface StandardPackageSkillView extends Omit<
  AssetDisplayMetadata,
  'name' | 'description'
> {
  packageId: string;
  packageKey: string;
  packageDigest: string;
  componentId: string;
  name: string;
  description: string;
  version: string | null;
  importedAt: string;
  availability: 'package-only' | 'published';
  skillId?: string;
  revisionId?: string;
  /** Digest consumed by Agent candidate dependency resolution. */
  publicationDigest?: string;
}

export interface PluginView extends Omit<AssetDisplayMetadata, 'description'> {
  installationHandle: string;
  packageKey: string;
  packageVersion: string;
  displayName: string;
  description: string;
  projectionDigest: string;
  policyReceiptDigest: string;
  componentKey: string;
  componentKind: 'builtin' | 'mcp_server' | 'http_toolset';
  pluginKey: string;
  definitionRevisionDigest: string;
  interfaceSchemaDigest: string;
  operations: string[];
  protocol: 'builtin' | 'http' | 'mcp';
}

export interface CreateTenantSkillRequest extends Omit<AssetLocalization, 'name' | 'description'> {
  key?: string;
  name: import('@keeco/contracts').AssetText;
  description?: import('@keeco/contracts').AssetText;
  instruction?: string;
}

export type SkillAssetKindView = 'instruction' | 'reference' | 'code';

export interface SkillAssetEntryView {
  path: string;
  kind: SkillAssetKindView;
  mediaType: string;
  contentDigest: string;
  sizeBytes: number;
}

export interface SkillManifestView extends AssetLocalization {
  schemaVersion: 'skill-manifest.tlaic.io/v1' | 'skill-manifest.tlaic.io/v2';
  /** v2 only: logical path of the instruction entry asset. */
  entry?: string;
  /** v1 only: inline entry document. */
  instructionTemplate?: string;
  inputSchemaDigest: string;
  outputSchemaDigest: string;
  pluginKeys?: string[];
  operations: string[];
  /** v2 only: the manifest digest closes over every asset digest. */
  assets?: SkillAssetEntryView[];
}

export interface TenantSkillRevisionView {
  id: string;
  tenantId: string;
  skillId: string;
  revisionNumber: number;
  status: 'ready' | 'needs_resolution';
  manifest?: SkillManifestView;
  manifestDigest?: string;
  sourceDigest?: string;
  reasonCodes?: string[];
  revoked: boolean;
  createdAt: string;
}

export interface SkillConversionDocumentInput {
  name: string;
  mediaType: string;
  content: string;
}

export interface SkillConversionInput {
  description: string;
  documents: SkillConversionDocumentInput[];
}

export interface CreateTenantSkillRevisionRequest {
  manifest?: SkillManifestView;
  sourceDigest?: string;
  conversion?: SkillConversionInput;
}

export type OpenSkillMarket = string;

export interface OpenSkillMarketView {
  id: string;
  displayName: string;
  supportsSearch: boolean;
  homepage?: string;
}

export interface SearchSkillImportsRequest {
  market: OpenSkillMarket;
  query: string;
  limit?: number;
}

export interface SkillImportRequest {
  market?: OpenSkillMarket;
  owner?: string;
  slug?: string;
  version?: string;
  /** owner/slug or a public skill URL (SkillHub / ClawHub / GitHub / SKILL.md) */
  ref?: string;
}

export interface SkillImportListingView {
  market: string;
  owner?: string;
  slug: string;
  name: string;
  description?: string;
  version?: string;
  sourceUrl?: string;
  tags?: string[];
}

export interface SkillImportReviewFindingView {
  code: string;
  severity: 'block' | 'warn' | 'info';
  message: string;
}

export interface SkillImportDraftView {
  key: string;
  name: string;
  description?: string;
  market: string;
  owner?: string;
  slug: string;
  version?: string;
  sourceUrl?: string;
  tags?: string[];
  operations: string[];
  instruction: string;
  inputSchema?: string;
  outputSchema?: string;
  sourceDigest: string;
  manifestDigest?: string;
  skippedFiles?: string[];
  review: {
    allowed: boolean;
    findings: SkillImportReviewFindingView[];
  };
}

export interface SkillImportPreviewView {
  draft: SkillImportDraftView;
  projectAction: 'create' | 'reuse' | 'update';
  revisionAction: 'create' | 'skip' | 'blocked';
}

export interface SkillImportResultView {
  projectId: string;
  revisionId?: string;
  key: string;
  projectAction: string;
  revisionAction: string;
  manifestDigest?: string;
  sourceDigest: string;
}

export interface SkillAssetMetadataView {
  contentDigest: string;
  mediaType: string;
  sizeBytes: number;
  createdBy?: string;
  createdAt: string;
}

export interface RevokeTenantSkillRevisionRequest {
  reasonCode: string;
}

export interface TenantSkillRevisionRevocationView {
  id: string;
  revisionId: string;
  reasonCode: string;
  createdAt: string;
}

export interface AgentLaunchResult {
  requestId: string;
  agentId: string;
  installationId: string;
  targetId: string;
  targetKind: 'installation';
  launchMode: 'internal_route';
  targetUrl: '/agent-runtime';
  routePath: '/agent-runtime';
  context: AgentLaunchContext;
  status: 'ready';
}

export interface FeedbackRecordView {
  id: string;
  tenantId?: string;
  userId?: string;
  title: string;
  description: string;
  category: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubmitFeedbackRequest {
  title: string;
  description: string;
  category?: string;
  source?: string;
  contactEmail?: string;
}

// ---- Employee notifications ----

export type AppNotificationLevel = 'info' | 'success' | 'warning' | 'error';

export interface AppNotificationView {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  body: string;
  level: AppNotificationLevel;
  actionLabel: string;
  actionRoute: string;
  readAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppNotificationsResponse {
  data: AppNotificationView[];
  unreadCount: number;
}

// ---- Identity: tenants ----

export interface TenantDTO {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  dingtalkCorpId?: string;
  tenantIdentifier?: string;
  enterpriseDomain?: string;
  managerEmails?: string[];
  plan?: TenantGovernancePlan;
  region?: TenantGovernanceRegion;
  defaultLanguage?: TenantDefaultLanguage;
  dataRetentionDays?: number;
  modelGroup?: TenantModelGroup;
  availableModels?: string[];
  agentVisibility?: TenantAgentVisibility;
  connectorScope?: TenantConnectorScope;
  ssoRequired?: boolean;
  apiKeyPolicy?: TenantApiKeyPolicy;
  auditRetentionDays?: number;
  sensitiveConfigLock?: boolean;
  workspaceLimit?: number;
  requestRateLimit?: number;
  softAlertThreshold?: number;
  hardBlockThreshold?: number;
  createdAt: string;
  updatedAt: string;
}

export type TenantGovernancePlan = 'basic' | 'professional' | 'enterprise' | 'internal';
export type TenantGovernanceRegion =
  'cn-east-shanghai' | 'cn-north-beijing' | 'ap-southeast-singapore';
export type TenantModelGroup = 'general' | 'restricted' | 'custom';
export type TenantAgentVisibility = 'tenant' | 'workspace' | 'private';
export type TenantConnectorScope = 'authorized' | 'all' | 'none';
export type TenantApiKeyPolicy = 'approval' | 'readonly' | 'disabled';
export type TenantDefaultLanguage = 'zh-CN' | 'en-US';

export interface TenantGovernanceConfig {
  tenantId: string;
  tenantIdentifier: string;
  enterpriseDomain: string;
  managerEmails: string[];
  plan: TenantGovernancePlan;
  region: TenantGovernanceRegion;
  defaultLanguage: TenantDefaultLanguage;
  dataRetentionDays: number;
  workspaceLimit: number;
  modelGroup: TenantModelGroup;
  availableModels: string[];
  agentVisibility: TenantAgentVisibility;
  connectorScope: TenantConnectorScope;
  requestRateLimit: number;
  softAlertThreshold: number;
  hardBlockThreshold: number;
  ssoRequired: boolean;
  apiKeyPolicy: TenantApiKeyPolicy;
  auditRetentionDays: number;
  sensitiveConfigLock: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateTenantGovernanceConfigRequest extends Omit<
  TenantGovernanceConfig,
  'tenantId' | 'createdAt' | 'updatedAt'
> {
  reason: string;
  acknowledged: boolean;
}

export interface CreateTenantRequest {
  name: string;
  status?: 'active' | 'suspended';
  dingtalkCorpId?: string;
}

export interface SuspendTenantRequest {
  reason?: string;
  acknowledged?: boolean;
}

export interface UpdateTenantRequest {
  name?: string;
  status?: 'active' | 'suspended';
}

// ---- Identity: users ----

export interface UserDTO {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  status: 'invited' | 'active' | 'suspended' | 'archived';
  roles?: RoleCode[];
  quotaTokenLimit?: number;
  quotaCostLimitCents?: number;
  quotaWarningThresholds?: number[];
  quotaOveragePolicy?: OveragePolicy;
  quotaStatus?: string;
  /** 所属团队 ID（单团队约束）；无团队时为 null。仅列表接口返回。 */
  teamId?: string | null;
  /** 所属团队名称；无团队时为空字符串。仅列表接口返回。 */
  teamName?: string;
  passwordResetRequired?: boolean;
  lastLoginAt?: string;
  loginFailureCount?: number;
  loginLocked?: boolean;
  loginRetryAfterSeconds?: number;
  createdAt: string;
  updatedAt: string;
}

export type LoginMethod = 'password' | 'email_otp' | 'feishu' | 'wecom' | 'dingtalk' | 'unknown';
export type LoginEventResult = 'success' | 'failure' | 'limited';
export type LoginDeviceType = 'desktop' | 'mobile' | 'tablet' | 'other';

export interface LoginEventDTO {
  id: string;
  userId?: string;
  account: string;
  method: LoginMethod;
  result: LoginEventResult;
  reason: string;
  ipAddress: string;
  userAgent: string;
  browser: string;
  operatingSystem: string;
  deviceType: LoginDeviceType;
  surface: LoginSurface | 'unknown';
  failureCount: number;
  remainingAttempts: number;
  requestId: string;
  occurredAt: string;
}

export interface LoginEventQuery extends TableQueryParams {
  method?: LoginMethod;
  result?: LoginEventResult;
  surface?: LoginSurface;
  deviceType?: LoginDeviceType;
  from?: string;
  to?: string;
}

export interface UserSecurityResult {
  userId: string;
  passwordChangeRequired: boolean;
}

export interface CreateUserRequest {
  email: string;
  displayName: string;
  role: RoleCode;
  /** Required whenever the tenant has not configured a default initial password. */
  defaultInitialPassword?: string;
}

export interface CreateUserResponse {
  user: UserDTO;
  temporaryPassword: string;
}

export interface DefaultInitialPasswordStatus {
  configured: boolean;
}

export interface SetDefaultInitialPasswordRequest {
  password: string;
}

export interface UpdateUserRolesRequest {
  roles: RoleCode[];
}

export interface UpdateUserRolesResponse {
  id: string;
  roles: RoleCode[];
}

export interface MemberDeliveryResponse {
  user: UserDTO;
  passwordChangeRequired: boolean;
  temporaryPassword?: string;
}

export interface GovernanceMetric {
  key: string;
  label: string;
  value: number;
  detail: string;
  tone: 'blue' | 'green' | 'orange' | 'red' | string;
}

export interface GovernanceRisk {
  key: string;
  severity: 'critical' | 'warning' | 'info' | string;
  title: string;
  evidence: string;
  action: string;
  resourceId?: string;
}

export interface TeamGovernanceNode {
  id: string;
  name: string;
  status: string;
  memberCount: number;
  activeCount: number;
  /** 上级团队 ID（团队树）；根团队为空。 */
  parentTeamId?: string | null;
  externalSource?: string;
  externalOrgId?: string;
  externalTeamId?: string;
  /** 团队月度 Token 总控，0 表示无上限；用量沿祖先链累计，子团队自然受上层总控约束。 */
  monthlyTokenLimit: number;
  /** 团队月度费用总控（分），0 表示无上限。 */
  monthlyCostLimitCents: number;
  /** 团队成员默认月度 Token 上限，0 表示未设置（沿祖先链继承，最终回落全员标准额度）。 */
  memberMonthlyTokenLimit: number;
  /** 团队成员默认月度费用上限（分），0 表示未设置（沿祖先链继承）。 */
  memberMonthlyCostLimitCents: number;
  createdAt: string;
}

export interface MemberGovernanceItem {
  id: string;
  accountId?: string | null;
  tenantId: string;
  email: string;
  displayName: string;
  status: UserDTO['status'];
  roles: RoleCode[];
  externalRoles: string[];
  teamIds: string[];
  teamNames: string[];
  primaryTeamId?: string;
  primaryTeamName?: string;
  monthlyTokens: number;
  monthlyCostCents: number;
  quotaTokenLimit: number;
  quotaCostLimitYuan: number;
  quotaWarningThresholds: number[];
  quotaOveragePolicy: OveragePolicy;
  quotaStatus: string;
  lastUsageAt?: string;
  runningAgentCount: number;
  apiKeyCount: number;
  risks: string[];
  /** 用户标签；表单已支持筛选，数据库字段后续接入。 */
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MembersGovernanceView {
  overview: GovernanceMetric[];
  teams: TeamGovernanceNode[];
  members: MemberGovernanceItem[];
  risks: GovernanceRisk[];
  generatedAt: string;
}

export interface RoleTemplateView {
  id: string;
  code: RoleCode;
  name: string;
  description: string;
  system: boolean;
  editable: boolean;
  disabledReason?: string;
  memberCount: number;
  permissions: string[];
  highRiskPermissions: string[];
  dataScopes: string[];
  createdAt: string;
}

export interface PermissionMatrixItem {
  permissionCode: string;
  resourceDomain: string;
  action: string;
  dataScope: string;
  highRisk: boolean;
  riskReason?: string;
  roles: RoleCode[];
}

export interface RoleMemberItem {
  id: string;
  email: string;
  displayName: string;
  status: UserDTO['status'];
  roles: RoleCode[];
  teamNames: string[];
}

export interface RoleGovernanceView {
  overview: GovernanceMetric[];
  roles: RoleTemplateView[];
  permissionMatrix: PermissionMatrixItem[];
  members: RoleMemberItem[];
  risks: GovernanceRisk[];
  generatedAt: string;
}

export interface TeamRequest {
  name: string;
  status?: string;
  /** 上级团队 ID；空字符串表示清空为根团队；缺省不修改。最大 5 层，后端防环校验。 */
  parentTeamId?: string;
  /** 团队月度 Token 总控，0 表示无上限；缺省不修改。 */
  monthlyTokenLimit?: number;
  /** 团队月度费用总控（分），0 表示无上限；缺省不修改。 */
  monthlyCostLimitCents?: number;
  /** 团队成员默认月度 Token 上限，0 表示未设置；缺省不修改。 */
  memberMonthlyTokenLimit?: number;
  /** 团队成员默认月度费用上限（分），0 表示未设置；缺省不修改。 */
  memberMonthlyCostLimitCents?: number;
}

export interface TeamMembersRequest {
  userIds: string[];
  role?: string;
}

export interface MemberImportRow {
  email: string;
  displayName: string;
  role?: RoleCode;
  teamName?: string;
}

export interface MemberImportRequest {
  dryRun: boolean;
  rows: MemberImportRow[];
}

export interface MemberImportResultRow {
  row: number;
  email: string;
  displayName: string;
  role: string;
  teamName?: string;
  status: string;
  errors?: string[];
  userId?: string;
}

export interface MemberImportResult {
  dryRun: boolean;
  imported: number;
  invalid: number;
  rows: MemberImportResultRow[];
}

export interface MemberDeactivationImpact {
  userId: string;
  apiKeyCount: number;
  runningAgentCount: number;
  ownedTeamCount: number;
  ownerTransferRequired: string[];
  affectedResources: string[];
  canDeactivate: boolean;
  requiresAcknowledgement: boolean;
}

export type EnterpriseAuthProvider = 'saml' | 'oidc' | 'ldap' | 'wecom' | 'feishu' | 'dingtalk';

export interface EnterpriseAuthSettings {
  id?: string;
  tenantId: string;
  provider: EnterpriseAuthProvider;
  enabled: boolean;
  corpId: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  extraConfig: Record<string, string>;
  hasClientSecret: boolean;
  clientSecretPreview?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateEnterpriseAuthSettingsRequest {
  enabled: boolean;
  corpId?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  scope?: string;
  authUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  extraConfig?: Record<string, string>;
}

export type OrgSyncStrategy = 'merge' | 'replace';

export interface OrgValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface OrgSyncSummary {
  departmentsCreated?: number;
  departmentsUpdated?: number;
  departmentsDisabled?: number;
  usersCreated?: number;
  usersUpdated?: number;
  usersDisabled?: number;
  membershipsUpserted?: number;
  membershipsRemoved?: number;
  rolesUpserted?: number;
  assignmentsUpserted?: number;
  assignmentsDisabled?: number;
  externalBindings?: number;
}

export interface OrgSyncResult {
  runId?: string;
  source: 'feishu' | 'dingtalk' | 'excel';
  externalOrgId: string;
  mode: 'dry_run' | 'apply' | 'jit';
  strategy: OrgSyncStrategy;
  snapshotDigest?: string;
  summary: OrgSyncSummary;
  issues?: OrgValidationIssue[];
  reused?: boolean;
}

export interface SSOProviderView {
  provider: EnterpriseAuthProvider;
  protocol: string;
  displayName: string;
  enabled: boolean;
  corpId: string;
  enterpriseDomain: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  hasClientSecret: boolean;
  clientSecretPreview?: string;
  certificateFingerprint?: string;
  certificateExpiresAt?: string;
  certificateStatus: string;
  domainVerified: boolean;
  syncEnabled: boolean;
  syncSuccessRate: number;
  loginSuccessRate: number;
  lastSyncAt?: string;
  fallbackStrategy: string;
  breakGlassAdmins: string[];
  claimMappings: Record<string, string>;
  groupMappings: Record<string, string>;
  risks: string[];
  updatedAt?: string;
}

export interface SSOGovernanceView {
  overview: GovernanceMetric[];
  providers: SSOProviderView[];
  risks: GovernanceRisk[];
  generatedAt: string;
}

export interface SSOTestResult {
  provider: EnterpriseAuthProvider;
  status: string;
  redirectResult: string;
  claims: Record<string, string>;
  groupMappings: Record<string, string>;
  failureReason?: string;
  auditAction: string;
}

export interface SSOSyncDryRunResult {
  provider: EnterpriseAuthProvider;
  status: string;
  create: number;
  update: number;
  disable: number;
  conflicts: string[];
}

export interface SSOCertificateRotationResult {
  provider: EnterpriseAuthProvider;
  certificateFingerprint: string;
  certificateExpiresAt: string;
  status: string;
}

export interface ServiceAccountView {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  ownerUserId?: string;
  ownerName?: string;
  ownerEmail?: string;
  ownerStatus?: string;
  status: string;
  scopes: string[];
  endpointScope: string[];
  modelScope: string[];
  workspaceScope: string[];
  ipAllowlist: string[];
  keyCount: number;
  activeKeyCount: number;
  lastUsedAt?: string;
  risks: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TenantAPIKeyView {
  id: string;
  tenantId: string;
  userId: string;
  ownerName: string;
  ownerEmail: string;
  ownerStatus: string;
  serviceAccountId?: string;
  serviceAccountName?: string;
  name: string;
  purpose: GatewayAPIKeyPurpose;
  appKind: GatewayAPIKeyAppKind;
  tokenPreview: string;
  status: GatewayAPIKeyStatus;
  scopes: string[];
  endpointScope: string[];
  modelScope: string[];
  workspaceScope: string[];
  ipAllowlist: string[];
  recentRequestCount: number;
  monthlyCallCount: number;
  lastUsedAt?: string;
  expiresAt?: string;
  rotationDueAt?: string;
  revokedAt?: string;
  risks: string[];
  createdAt: string;
  updatedAt: string;
}

export interface APIKeyRiskItem {
  key: string;
  severity: 'critical' | 'warning' | 'info' | string;
  title: string;
  evidence: string;
  action: string;
  resourceId: string;
}

export interface APIKeyGovernanceView {
  overview: GovernanceMetric[];
  serviceAccounts: ServiceAccountView[];
  keys: TenantAPIKeyView[];
  risks: APIKeyRiskItem[];
  generatedAt: string;
}

export interface GatewaySecurityRuleView {
  name: string;
  pattern: string;
  kind: string;
}

export interface GatewaySecurityPolicyView {
  tenantId: string;
  systemPrompt: string;
  allowTools: boolean;
  dlpEnabled: boolean;
  wafEnabled: boolean;
  maxBodyBytes: number;
  clientMtlsRequired: boolean;
  dlpRules: GatewaySecurityRuleView[];
  wafRules: GatewaySecurityRuleView[];
}

export interface UpdateGatewaySecurityPolicyRequest {
  systemPrompt?: string;
  allowTools?: boolean;
  dlpEnabled?: boolean;
  wafEnabled?: boolean;
  maxBodyBytes?: number;
  clientMtlsRequired?: boolean;
  dlpRules?: GatewaySecurityRuleView[];
  wafRules?: GatewaySecurityRuleView[];
}

export interface UpsertServiceAccountRequest {
  name: string;
  description?: string;
  ownerUserId?: string;
  status?: string;
  scopes?: string[];
  endpointScope?: string[];
  modelScope?: string[];
  workspaceScope?: string[];
  ipAllowlist?: string[];
}

export interface CreateTenantAPIKeyRequest {
  name?: string;
  purpose?: GatewayAPIKeyPurpose;
  expiresAt?: string | null;
  scopes?: string[];
  endpointScope?: string[];
  modelScope?: string[];
  workspaceScope?: string[];
  ipAllowlist?: string[];
}

export interface RotateTenantAPIKeyRequest {
  overlapHours?: number;
  reason?: string;
}

export interface TenantAPIKeyCreatedResponse {
  key: TenantAPIKeyView;
  token: string;
}

// ---- Modelhub: providers ----

/** @deprecated Provider identity is now providerKey. */
export type ProviderKind = 'openai_compatible' | 'anthropic' | 'qwen' | 'deepseek';

export interface ProviderView {
  id: string;
  tenantId: string;
  providerKey?: string;
  name: string;
  /** @deprecated Use providerKey. */
  kind?: ProviderKind;
  baseUrl: string;
  rpmLimit: number;
  tpmLimit: number;
  status: 'active' | 'disabled';
  hasCredential: boolean;
  credentialStatus: 'ok' | 'unavailable' | 'missing';
  credentialMessage?: string;
  apiKeyPreview?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SelfMaasProviderView = ProviderView;

export interface CreateProviderRequest {
  providerKey?: string;
  name: string;
  /** @deprecated Use providerKey. */
  kind?: ProviderKind;
  baseUrl: string;
  apiKey: string;
  rpmLimit?: number | null;
  tpmLimit?: number | null;
}

export interface UpdateProviderRequest {
  name?: string;
  baseUrl?: string;
  /** Omit to leave the stored credential untouched. */
  apiKey?: string;
  rpmLimit?: number | null;
  tpmLimit?: number | null;
  status?: 'active' | 'disabled';
}

export interface DiscoverProviderModelsRequest {
  providerId?: string;
  /** @deprecated Discovery now uses the persisted provider contract. */
  kind?: ProviderKind;
  baseUrl?: string;
  apiKey?: string;
}

export interface DiscoveredProviderModelsPagination {
  pageSize: number;
  pagesFetched: number;
  modelsFetched: number;
  total?: number;
  hasMore: boolean;
  truncated: boolean;
}

export interface DiscoverProviderModelsResponse extends ListResponse<
  DiscoveredProviderModel,
  DiscoveredProviderModelsPagination
> {
  pagination?: DiscoveredProviderModelsPagination;
  /** Compatibility alias; new callers should use data. */
  models?: DiscoveredProviderModel[];
}

export interface DiscoveredProviderModel {
  id: string;
  displayName?: string;
  ownedBy?: string;
  contextLength?: number;
  maxOutputTokens?: number;
  createdAt?: string;
}

export type ProviderProtocolCheckStatus = 'passed' | 'failed';
export type ProviderProtocolCheckFailureKind =
  | ''
  | 'invalid_target'
  | 'transport_error'
  | 'authentication_failed'
  | 'endpoint_not_found'
  | 'rate_limited'
  | 'request_rejected'
  | 'upstream_error';

export interface ProviderProtocolCheckResult {
  status: ProviderProtocolCheckStatus;
  protocol: ModelProtocol;
  endpointPath: string;
  endpointExists: boolean;
  statusCode: number;
  latencyMs: number;
  upstreamRequestId?: string;
  failureKind: ProviderProtocolCheckFailureKind;
  evidenceId?: string;
  evidencePersisted: boolean;
}

export interface ProviderProtocolCheckEvidence {
  id: string;
  tenantId?: string;
  providerId: string;
  actorUserId?: string;
  protocol: ModelProtocol;
  status: ProviderProtocolCheckStatus;
  endpointPath: string;
  endpointExists: boolean;
  statusCode: number;
  latencyMs: number;
  upstreamRequestId?: string;
  failureKind: ProviderProtocolCheckFailureKind;
  providerUpdatedAt: string;
  createdAt: string;
}

// ---- Modelhub: catalog ----

export interface ModelSpecView {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  id: string;
  vendor: string;
  publisher: string;
  officialName: string;
  baseModelName: string;
  /** Compatibility projection; matches baseModelName. */
  displayName: string;
  modelTypes: string[];
  modelFeatures: string[];
  modalities: string[];
  contextWindow: number;
  maxOutputTokens: number;
  modelSource: ModelSource;
  description: string;
  openDocUrl: string;
  /** Official release date (YYYY-MM-DD), or null when no exact first-party date is published. */
  releaseDate: string | null;
  status: 'stable' | 'preview' | 'deprecated';
  builtin: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpsertModelSpecRequest {
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  id: string;
  vendor: string;
  publisher: string;
  officialName: string;
  baseModelName: string;
  modelTypes: string[];
  modelFeatures: string[];
  modalities: string[];
  contextWindow: number;
  maxOutputTokens: number;
  modelSource: ModelSource;
  description: string;
  openDocUrl: string;
  releaseDate?: string | null;
  status: ModelSpecView['status'];
}

export interface ProtocolSpecView {
  id: ModelProtocol;
  displayName: string;
  endpointPath: string;
  sortOrder: number;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ModelPriceTier {
  id?: string;
  modelCatalogId?: string;
  minInputTokens: number;
  maxInputTokens?: number | null;
  minOutputTokens?: number;
  maxOutputTokens?: number | null;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  /** Compatibility projections returned for older clients. */
  inputPriceCentsPer1k?: number;
  outputPriceCentsPer1k?: number;
  implicitCacheHitPriceCentsPer1k?: number;
  explicitCacheReadPriceCentsPer1k?: number;
  explicitCacheCreate5mPriceCentsPer1k?: number;
  explicitCacheCreate1hPriceCentsPer1k?: number;
}

export interface CatalogView extends AssetDisplayMetadata {
  webSearchEnabled?: boolean;
  inferencePricing?: Partial<Record<ModelProtocol, InferencePrice>>;
  id: string;
  tenantId: string;
  providerId: string;
  modelSpecId?: string;
  modelId: string;
  legacyModelIds?: string[];
  upstreamModelId: string;
  upstreamModelName?: string;
  baseModelName?: string;
  /** Offering display name exposed to this caller; may differ from baseModelName. */
  displayName: string;
  modelVendor?: string;
  modelTypes: string[];
  modelFeatures: string[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  /** @deprecated Native passthrough no longer rewrites provider parameters. */
  parameterPolicy?: ModelParameterPolicy;
  contextLength: number;
  modelSource: ModelSource;
  priceCurrency: PriceCurrency;
  inputPriceCurrency: PriceCurrency;
  outputPriceCurrency: PriceCurrency;
  cachePriceCurrency: PriceCurrency;
  inputPriceCentsPer1k: number;
  outputPriceCentsPer1k: number;
  cachePriceCentsPer1k: number;
  implicitCacheHitPriceCentsPer1k: number;
  explicitCacheReadPriceCentsPer1k: number;
  explicitCacheCreate5mPriceCentsPer1k: number;
  explicitCacheCreate1hPriceCentsPer1k: number;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  maxOutputTokens?: number | null;
  priceTiers?: ModelPriceTier[];
  status: 'enabled' | 'disabled';
  tagRefs?: GlobalTagView[];
  createdAt?: string;
  updatedAt?: string;
}

export interface SelfMaasCatalogView extends CatalogView {
  providerKey?: string;
  providerName: string;
  /** @deprecated Use providerKey. */
  providerKind: string;
  providerBaseUrl: string;
}

export type PriceCurrency = 'CNY' | 'USD';
export type ModelSource = 'open' | 'closed' | 'unknown';
export type ModelProtocol =
  | 'openai.chat'
  | 'openai.embeddings'
  | 'openai.responses'
  | 'anthropic.messages'
  | 'gemini.generate_content'
  | 'cohere.rerank'
  | 'openai.images.generations'
  | 'openai.images.edits'
  | 'openai.images.variations'
  | 'openai.audio.speech'
  | 'openai.audio.transcriptions'
  | 'dashscope.asr.realtime'
  | 'openai.audio.translations'
  | 'ark.chat';

export interface InferencePrice {
  reserveTokens?: number;
  unit: 'request' | 'image' | 'input_character' | 'audio_second' | 'search_unit' | 'token';
  pricePerUnit?: string | number;
  reserveQuantity?: string | number;
}

export interface ModelProtocolCapability {
  /** Model declarations, separate from gateway transport support; absent means unknown. */
  inputModalities?: Array<'text' | 'image' | 'audio' | 'video' | 'document'>;
  outputModalities?: Array<'text' | 'image' | 'audio' | 'video' | 'document'>;
  toolResultModalities?: Array<'text' | 'image' | 'audio' | 'video' | 'document'>;
  /** Explicit provider interface; absent/empty leaves native search disabled. */
  webSearch?:
    | ''
    | 'web_search'
    | 'web_search_20250305'
    | 'google_search'
    | 'web_search_options'
    | 'enable_search'
    | 'web_search_tool';
  streaming?: boolean;
  nonStreaming?: boolean;
  tools?: boolean;
  reasoning?: boolean;
  idempotentReplay?: boolean;
  evidence?: string;
  /** One revision drives both application rendering and Gateway wire compilation. */
  parameterProfile?: ModelParameterProfile;
}

export type ModelParameterValue = string | number | boolean;

export interface ModelParameterProfile {
  revision: string;
  controls: ModelParameterControl[];
  compatibilityRules?: ModelParameterCompatibilityRule[];
}

export interface ModelParameterControl {
  id: string;
  label: string;
  description?: string;
  widget: 'select' | 'integer' | 'toggle';
  default?: ModelParameterValue;
  options?: Array<{ value: string; label: string; description?: string }>;
  minimum?: number;
  maximum?: number;
  /** Gateway-owned execution schema; applications render metadata but never interpret bindings. */
  bindings: Array<{
    target: 'body' | 'header' | 'query';
    path: string;
    operation?: 'set' | 'remove';
    values?: Record<string, ModelParameterValue | ModelParameterValue[]>;
  }>;
}

export interface ModelParameterCompatibilityRule {
  when: 'forced_tool_choice';
  actions: Array<{
    target: 'body' | 'header' | 'query';
    path: string;
    operation: 'set' | 'remove';
    value?: ModelParameterValue | ModelParameterValue[];
  }>;
}

/** @deprecated Native passthrough no longer rewrites provider parameters. */
export interface ModelParameterPolicyRule {
  id: string;
  protocol?: ModelProtocol;
  drop?: string[];
  rename?: Record<string, string>;
  force?: ModelParameterMap;
}

/** @deprecated Native passthrough no longer rewrites provider parameters. */
export interface ModelParameterPolicy {
  rules: ModelParameterPolicyRule[];
}

export type ProtocolRouteStrategy = 'reject' | 'native' | 'pass';

export interface ProtocolRouteEdge {
  ingressProtocol: string;
  upstreamProtocol: string;
  strategy: ProtocolRouteStrategy;
}

export interface ProtocolRouteGraph {
  modelId: string;
  protocols: string[];
  edges: ProtocolRouteEdge[];
}

export type ProtocolRouteEdgeVerifyStatus = 'ok' | 'failed' | 'skipped';

export interface ProtocolRouteEdgeVerifyResult {
  ingressProtocol: string;
  upstreamProtocol: string;
  strategy: ProtocolRouteStrategy | string;
  status: ProtocolRouteEdgeVerifyStatus;
  code: string;
  message: string;
}

export interface ProtocolRouteGraphVerifyResult {
  modelId: string;
  status: ProtocolRouteEdgeVerifyStatus;
  openEdgeCount: number;
  okCount: number;
  failedCount: number;
  edges: ProtocolRouteEdgeVerifyResult[];
}

export type ProviderRouteKind = 'catalog_default' | 'manual';

export interface ProviderRouteRuntimeView {
  state: 'closed' | 'open' | 'half_open';
  healthy: boolean;
  attempts: number;
  successes: number;
  failures: number;
  consecutiveFailures: number;
  latencyMs: number;
  openUntil?: string | null;
  lastSuccessAt?: string | null;
  lastFailureAt?: string | null;
  lastFailureCode?: string;
}

export interface ProviderRouteView {
  id: string;
  tenantId: string;
  modelCatalogId: string;
  providerId: string;
  upstreamModelId: string;
  priority: number;
  weight: number;
  complianceTags: string[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  /** @deprecated Native passthrough no longer rewrites provider parameters. */
  parameterPolicy?: ModelParameterPolicy;
  status: 'enabled' | 'disabled';
  routeKind: ProviderRouteKind;
  runtime?: ProviderRouteRuntimeView | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderRouteMutationRequest {
  providerId: string;
  upstreamModelId: string;
  priority: number;
  weight: number;
  complianceTags?: string[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  /** @deprecated Native passthrough no longer rewrites provider parameters. */
  parameterPolicy?: ModelParameterPolicy;
  status: 'enabled' | 'disabled';
}

export interface CreateCatalogRequest extends AssetLocalization {
  protocol?: ModelProtocol;
  webSearchEnabled?: boolean;
  inferencePricing?: Partial<Record<ModelProtocol, InferencePrice>>;
  providerId: string;
  modelSpecId?: string;
  modelId?: string;
  upstreamModelId: string;
  upstreamModelName?: string;
  baseModelName?: string;
  /** Compatibility input for older clients. */
  displayName?: string;
  modelVendor?: string;
  modelTypes?: string[];
  modelFeatures?: string[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  /** @deprecated Native passthrough no longer rewrites provider parameters. */
  parameterPolicy?: ModelParameterPolicy;
  contextLength?: number;
  modelSource?: ModelSource;
  priceCurrency?: PriceCurrency;
  inputPriceCurrency?: PriceCurrency;
  outputPriceCurrency?: PriceCurrency;
  cachePriceCurrency?: PriceCurrency;
  inputPriceCentsPer1k?: number;
  outputPriceCentsPer1k?: number;
  cachePriceCentsPer1k?: number;
  implicitCacheHitPriceCentsPer1k?: number;
  explicitCacheReadPriceCentsPer1k?: number;
  explicitCacheCreate5mPriceCentsPer1k?: number;
  explicitCacheCreate1hPriceCentsPer1k?: number;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  maxOutputTokens?: number | null;
  priceTiers?: ModelPriceTier[];
}

export interface UpdateCatalogRequest extends CreateCatalogRequest {
  status?: 'enabled' | 'disabled';
}

// ---- Modelhub: grants ----

export interface GrantView {
  id: string;
  tenantId: string;
  modelCatalogId: string;
  scope: 'tenant' | 'team' | 'user';
  subjectId: string;
  status: 'enabled' | 'disabled';
}

export interface CreateGrantRequest {
  modelCatalogId: string;
  scope: 'tenant' | 'team' | 'user';
  subjectId: string;
}

// ---- Modelhub: self authorized models ----

/** Authorized execution-model projection normalized for Agent/Workflow authoring. */
export interface AuthorizedModelAuthoringView extends AssetDisplayMetadata {
  /** Gateway-projected protocol evidence retained for prompt debugging. */
  nativeProtocols?: ModelProtocol[];
  ingressProtocols?: ModelProtocol[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  modelCatalogId: string;
  modelId: string;
  displayName: string;
  providerId: string;
  providerName: string;
  modelTypes: string[];
  /** Retained for future deep-thinking / capability gates. */
  modelFeatures: string[];
}

export interface AuthorizedModel extends AssetDisplayMetadata {
  /** Catalog entity ID returned by the local model projection. */
  id?: string;
  enterpriseProvided?: boolean;
  webSearchEnabled?: boolean;
  inferencePricing?: Partial<Record<ModelProtocol, InferencePrice>>;
  /** Catalog row id; preferred key for self protocol-route-graph lookups. */
  modelCatalogId?: string;
  /** Optional platform-owned model asset referenced by this channel. */
  modelSpecId?: string;
  modelId: string;
  upstreamModelId: string;
  upstreamModelName?: string;
  baseModelName?: string;
  /** Offering display name exposed to this caller; may differ from baseModelName. */
  displayName: string;
  modelVendor?: string;
  modelSource?: ModelSource;
  modelTypes: string[];
  modelFeatures: string[];
  /** Whether this model is granted to every employee in the tenant. */
  tenantGrantEnabled?: boolean;
  /** Graph has generative native edge and at least one enabled channel. */
  codingAgentReady?: boolean;
  /** Graph-derived same-protocol native edges when a channel exists. */
  nativeProtocols?: ModelProtocol[];
  /** Graph-derived callable ingress protocols when a channel exists. */
  ingressProtocols?: ModelProtocol[];
  protocolCapabilities?: Partial<Record<ModelProtocol, ModelProtocolCapability>>;
  contextLength: number;
  providerId: string;
  providerKey?: string;
  providerName: string;
  /** @deprecated Use providerKey. */
  providerKind: string;
  baseUrl: string;
  rpmLimit?: number;
  tpmLimit?: number;
  priceCurrency: PriceCurrency;
  inputPriceCurrency: PriceCurrency;
  outputPriceCurrency: PriceCurrency;
  cachePriceCurrency: PriceCurrency;
  inputPriceCentsPer1k: number;
  outputPriceCentsPer1k: number;
  cachePriceCentsPer1k: number;
  implicitCacheHitPriceCentsPer1k: number;
  explicitCacheReadPriceCentsPer1k: number;
  explicitCacheCreate5mPriceCentsPer1k: number;
  explicitCacheCreate1hPriceCentsPer1k: number;
  inputPricePer1k?: number;
  outputPricePer1k?: number;
  implicitCacheHitPricePer1k?: number;
  explicitCacheReadPricePer1k?: number;
  cacheCreationPricePer1k?: number;
  reasoningOutputPricePer1k?: number;
  imageOutputPricePer1k?: number;
  maxOutputTokens?: number | null;
  priceTiers?: ModelPriceTier[];
  /** Included only by the single-model detail endpoint. */
  modelAsset?: ModelSpecView | null;
}

export interface AuthorizedModelRevisionView {
  modelId: string;
  modelCatalogId: string;
  providerId: string;
  providerRouteId: string;
  providerKey: string;
  upstreamModelId: string;
  ingressProtocol: ModelProtocol;
  upstreamProtocol: ModelProtocol;
  routeStrategy: 'native' | 'pass';
  revisionDigest: string;
}

// ---- MaaS gateway: OpenAI-compatible chat ----

export type ChatCompletionRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatCompletionFunctionCall {
  name?: string;
  arguments?: string;
}

export interface ChatCompletionToolCall {
  id?: string;
  index?: number;
  type?: string;
  function?: ChatCompletionFunctionCall;
}

export interface ChatCompletionToolCallDelta {
  id?: string;
  index?: number;
  type?: string;
  name?: string;
  arguments?: string;
}

export interface ChatCompletionMessage {
  role: ChatCompletionRole;
  content: string;
  reasoning_content?: string;
  tool_calls?: ChatCompletionToolCall[];
  function_call?: ChatCompletionFunctionCall;
  name?: string;
  tool_call_id?: string;
}

export interface KeeCoTraceMetadata {
  callerType: 'tl_agent' | 'coding_agent' | 'gateway_api' | 'self_gateway';
  agentId?: string;
  agentName?: string;
  callerRuntime?: string;
  mode?: 'agent' | string;
  tools?: string[];
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatCompletionMessage[];
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  reasoning_effort?: 'low' | 'medium' | 'high' | string;
  thinking?: {
    type?: 'enabled' | 'disabled' | string;
    level?: string;
    budget_tokens?: number;
    [key: string]: unknown;
  };
  tools?: unknown[];
  tool_choice?: unknown;
  response_format?: unknown;
  tlaicTrace?: KeeCoTraceMetadata;
}

export interface ChatCompletionChoice {
  index: number;
  message?: ChatCompletionMessage;
  delta?: Partial<ChatCompletionMessage>;
  finish_reason?: string | null;
}

export interface ChatCompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
}

export interface ChatCompletionResponse {
  id?: string;
  request_id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: ChatCompletionChoice[];
  usage?: ChatCompletionUsage;
}

export interface GatewayModelView {
  id: string;
  object: 'model';
  owned_by?: string;
  context_length?: number;
  model_types?: string[];
  model_capabilities?: string[];
}

export interface GatewayModelListResponse {
  object: 'list';
  data: GatewayModelView[];
}

// ---- Agent conversations ----

export type AgentMessageRole = 'system' | 'user' | 'assistant';
export type AgentMessageStatus = 'completed' | 'failed';

export interface AgentConversation {
  id: string;
  tenantId: string;
  userId: string;
  agentId: string;
  agentName: string;
  modelId: string;
  modelName: string;
  title: string;
  lastMessage: string;
  messageCount: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessage {
  id: string;
  conversationId: string;
  tenantId: string;
  userId: string;
  role: AgentMessageRole;
  content: string;
  modelId: string;
  status: AgentMessageStatus;
  latencyMs: number;
  meta: AgentMessageMeta;
  createdAt: string;
}

export interface AgentConversationDetail {
  conversation: AgentConversation;
  messages: AgentMessage[];
}

export interface AgentRuntimeConfig {
  agentId: string;
  tenantAgentId: string;
  agentKey: string;
  agentName: string;
  systemPrompt: string;
  runtimeProvider: string;
  runtimeClass: string;
  launchMode: string;
}

export interface AgentFileMeta {
  name: string;
  size?: number;
  mimeType?: string;
  contentPreview?: string;
}

export interface AgentProcessStepMeta {
  id: string;
  kind:
    | 'reasoning'
    | 'memory'
    | 'tool_call'
    | 'skill_call'
    | 'plugin_call'
    | 'workflow_call'
    | 'artifact_call';
  title: string;
  detail?: string;
  content?: string;
  status?: 'running' | 'done' | 'failed';
  durationMs?: number;
}

export interface AgentMessageMeta {
  mode?: 'agent' | string;
  agentId?: string;
  tenantAgentId?: string;
  agentKey?: string;
  agentName?: string;
  runtimeProvider?: string;
  responseLanguage?: string;
  thinkingMode?: string;
  files?: AgentFileMeta[];
  requestId?: string;
  modelName?: string;
  reasoningContent?: string;
  processSteps?: AgentProcessStepMeta[];
}

export interface CreateAgentConversationRequest {
  agentId?: string;
  agentName?: string;
  modelId?: string;
  modelName?: string;
  title: string;
}

export interface UpdateAgentConversationRequest {
  title?: string;
  pinned?: boolean;
}

export interface CreateAgentMessageRequest {
  role: AgentMessageRole;
  content: string;
  modelId?: string;
  status?: AgentMessageStatus;
  latencyMs?: number;
  meta?: AgentMessageMeta;
  agentId?: string;
  agentKey?: string;
  agentName?: string;
  responseLanguage?: string;
  files?: AgentFileMeta[];
}

export interface UserTaskDefaultsView {
  modelPreference: string;
  permissionMode: 'always_ask' | 'on_demand' | 'full_access';
  thinkingEffort: 'low' | 'standard' | 'high';
  speedPreference: 'fast' | 'balanced' | 'stable';
  pluginIds?: string[];
}

export interface AgentPluginOverrideView {
  agentId: string;
  addPluginIds: string[];
  excludePluginIds: string[];
}

export interface PluginCombinationView {
  collaborationPluginIds: string[];
  agentOverrides: AgentPluginOverrideView[];
}

export interface SessionPluginCatalogView {
  items: ExecutionPluginCatalogItemView[];
}
/** Historical import compatibility; there is only one Session catalog. */
export type CollaborationPluginCatalogView = SessionPluginCatalogView;

export interface UpdateRuntimeModelPreferenceRequest {
  modelScope: 'tenant' | 'personal';
  defaultModelId: string;
  defaultModelName?: string;
  providerName?: string;
}

export interface RuntimeModelPreferenceView {
  modelScope: 'tenant' | 'personal';
  defaultModelId: string;
  defaultModelRef?: string;
  defaultModelName?: string;
  defaultModelSource?: string;
  authorizedModelCount: number;
  runtimeApplied: boolean;
  runtimeApplyStatus: 'pending_next_runtime_sync';
}

// ---- Usage ----

export interface UsageTotals {
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  implicitCacheHitTokens: number;
  explicitCacheReadTokens: number;
  explicitCacheCreateTokens: number;
  /** Settled cost in major units (yuan). Authoritative for statistics. */
  cost?: number | string;
  /** Legacy minor-unit projection of `cost` (ROUND(cost*100)). Prefer `cost` for new UI. */
  costCents: number;
  costByCurrency?: CostByCurrency[];
}

export interface UsageBreakdown extends UsageTotals {
  id: string;
  label: string;
}

export interface CostByCurrency {
  currency: PriceCurrency;
  /** Exact cost in major currency units. Authoritative. */
  cost?: number | string;
  /** Legacy minor-unit projection of `cost`. Prefer `cost` for new UI. */
  costCents: number;
}

export interface UsageSummary {
  tenantId?: string;
  userId?: string;
  scope?: 'platform' | 'tenant' | 'self';
  from: string;
  to: string;
  billingPeriod?: UsageBillingPeriod;
  totals: UsageTotals;
  trend?: UsageTrendPoint[];
  meta?: UsageStatisticsMeta;
  byTenant?: UsageBreakdown[];
  byUser?: UsageBreakdown[];
  byModel?: UsageBreakdown[];
  byInstance?: UsageBreakdown[];
  byTeam?: UsageBreakdown[];
  byProvider?: UsageBreakdown[];
  byAgent?: UsageBreakdown[];
  byApplication?: UsageBreakdown[];
  byOperation?: UsageBreakdown[];
  byStatus?: UsageBreakdown[];
  byApiKey?: UsageBreakdown[];
}

export interface UsageBillingPeriod {
  /** 周期起始日；例如 6 日对应展示区间 08-06 至 09-05。 */
  cycleDay: number;
  key: string;
  /** 含起始时刻。 */
  start: string;
  /** 不含结束时刻；界面展示的末日为此前一日。 */
  end: string;
}

export interface UsageTrendPoint extends UsageTotals {
  bucket: string;
  successCount: number;
  failureCount: number;
  /** Distinct users with real usage in this bucket. */
  activeUserCount?: number;
  latencyP50Ms?: number;
  latencyP95Ms?: number;
  latencyP99Ms?: number;
}

export interface UsageStatisticsMeta {
  generatedAt: string;
  dataFreshnessSeconds: number;
  sourceLagSeconds: number;
  isRecalculating: boolean;
  hasMissingEvents: boolean;
  pendingDeliveryEvents: number;
  failedDeliveryEvents: number;
  lastSuccessfulEventAt?: string;
  healthStatus: 'healthy' | 'degraded' | 'recalculating';
}

export interface UsageQueryParams {
  month?: string;
  days?: number;
  from?: string;
  to?: string;
  interval?: 'day' | 'hour' | 'month';
  sections?: string;
  metric?: 'tokens' | 'cost' | 'requests';
  /** 使用当前租户最近结算周期；仅租户和个人统计接口支持。 */
  period?: 'billing';
  /** 限定到该团队及其全部下级团队成员（任意层级）的用量。 */
  teamId?: string;
  /** 限定到租户内的单个成员；仅租户级统计接口接受该作用域。 */
  userId?: string;
}

export interface GatewayRequestTraceStage {
  stage: string;
  status: string;
  message?: string;
  latencyMs: number;
  at: string;
}

export type GatewayLLMPayloadKind = 'llm_request' | 'llm_response';

export interface GatewayLLMCaptureSummary {
  status: 'unavailable' | 'pending' | 'complete' | 'failed';
  requestBytes: number;
  responseBytes: number;
  responseChunks: number;
  completedAt?: string | null;
  error: string;
}

export interface GatewayLLMPayload {
  id: number;
  kind: GatewayLLMPayloadKind;
  sequence: number;
  protocol: string;
  mediaType: string;
  isStream: boolean;
  isTerminal: boolean;
  payloadBase64: string;
  byteLength: number;
  sha256: string;
  observedAt: string;
  createdAt: string;
}

export interface GatewayLLMContextQuery {
  afterId?: number;
  limit?: number;
}

export interface GatewayLLMContextPage {
  requestId: string;
  capture: GatewayLLMCaptureSummary;
  data: GatewayLLMPayload[];
  pagination: {
    nextAfterId: number;
    hasMore: boolean;
  };
}

export interface GatewayRequestTraceSpan {
  traceId?: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: string;
  status: string;
  message?: string;
  startedAt: string;
  endedAt?: string;
  durationMs: number;
  attributes?: GatewayTraceAttributes;
  errorReason?: string;
  errorMessage?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  costCents?: number;
  costCurrency?: PriceCurrency | 'UNKNOWN';
}

export interface GatewayRequestTrace {
  requestId: string;
  traceId?: string;
  tenantId: string;
  userId: string;
  userDisplayName?: string;
  userEmail?: string;
  teamId?: string;
  instanceId?: string;
  modelCatalogId?: string;
  providerId?: string;
  clientId?: string;
  clientKind?: string;
  clientLabel?: string;
  clientApp: string;
  clientVersion?: string;
  clientDetection: string;
  applicationId?: string;
  appKind?: string;
  callerType?: string;
  agentId?: string;
  agentName?: string;
  callerName?: string;
  callerRuntime?: string;
  operation: string;
  streaming: boolean;
  provider?: string;
  modelId?: string;
  modelName?: string;
  platformModel?: string;
  upstreamModel?: string;
  routeDecision?: GatewayRouteDecision;
  status: 'started' | 'succeeded' | 'failed' | string;
  stage: string;
  statusCode: number;
  errorReason?: string;
  errorMessage?: string;
  requestSnapshot?: ExternalProtocolSnapshot;
  responseSnapshot?: ExternalProtocolSnapshot;
  stageEvents?: GatewayRequestTraceStage[];
  spans?: GatewayRequestTraceSpan[];
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  implicitCacheHitTokens: number;
  explicitCacheReadTokens: number;
  explicitCacheCreate5mTokens: number;
  explicitCacheCreate1hTokens: number;
  costCents: number;
  costCurrency: PriceCurrency | 'UNKNOWN';
  latencyMs: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface GatewayRequestTraceQuery {
  page?: number;
  pageSize?: number;
  requestId?: string;
  traceId?: string;
  search?: string;
  status?: string;
  callerType?: string;
  agentId?: string;
  gatewayRevision?: string;
  gatewayInstance?: string;
  from?: string;
  to?: string;
  interval?: 'hour' | 'day';
  limit?: number;
}

export interface GatewayRequestTraceList {
  data: GatewayRequestTrace[];
  pagination: PaginationMeta;
}

export interface GatewayRequestTraceStatisticsTotals {
  requestCount: number;
  succeededCount: number;
  failedCount: number;
  successRate: number;
  avgLatencyMs: number;
  avgFirstChunkLatencyMs: number;
  totalTokens: number;
  costCents: number;
  costCurrency: string;
  abnormalCount: number;
}

export interface GatewayRequestTraceTrendPoint {
  bucket: string;
  requestCount: number;
  succeededCount: number;
  failedCount: number;
}

export interface GatewayRequestTraceStatusCount {
  status: string;
  count: number;
}

export interface GatewayRequestTraceStatistics {
  totals: GatewayRequestTraceStatisticsTotals;
  trend: GatewayRequestTraceTrendPoint[];
  byStatus: GatewayRequestTraceStatusCount[];
}

export interface UsageExportJob {
  id: string;
  tenantId: string;
  requestedBy?: string;
  scope: string;
  filters: UsageExportFilters;
  status: string;
  rowCount: number;
  createdAt: string;
}

export interface UsageExportRow {
  createdAt: string;
  userId: string;
  teamId?: string;
  instanceId?: string;
  modelCatalogId?: string;
  providerId?: string;
  requestId: string;
  clientId?: string;
  clientKind?: string;
  clientLabel?: string;
  agentId?: string;
  agentName?: string;
  modelId?: string;
  modelName?: string;
  applicationId?: string;
  appKind?: string;
  provider?: string;
  platformModel?: string;
  upstreamModel?: string;
  operation?: string;
  statusCode: number;
  errorReason?: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  implicitCacheHitTokens: number;
  explicitCacheReadTokens: number;
  explicitCacheCreate5mTokens: number;
  explicitCacheCreate1hTokens: number;
  costCents: number;
  costCurrency: PriceCurrency;
  latencyMs: number;
  hasUsage: boolean;
}

export interface UsageExportDetail {
  job: UsageExportJob;
  rows: UsageExportRow[];
}

export interface UsageRecalculationJob {
  id: string;
  tenantId: string;
  requestedBy?: string;
  from: string;
  to: string;
  status: string;
  result: UsageRecalculationResult;
  errorReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderBill {
  id: string;
  tenantId: string;
  providerId?: string;
  billingMonth: string;
  currency: PriceCurrency;
  amountCents: number;
  fileName?: string;
  fileSha256?: string;
  importedBy?: string;
  status: string;
  createdAt: string;
}

export interface ImportProviderBillRequest {
  providerId?: string;
  billingMonth: string;
  currency?: PriceCurrency;
  amountCents: number;
  fileName?: string;
  fileContent?: string;
}

export interface BillingCalibration {
  id: string;
  tenantId: string;
  providerBillId?: string;
  providerId?: string;
  billingMonth: string;
  estimatedCostCents: number;
  billedCostCents: number;
  differenceCents: number;
  differenceRatio: number;
  reason: string;
  status: string;
  confirmedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExchangeRate {
  id: string;
  baseCurrency: PriceCurrency;
  quoteCurrency: PriceCurrency;
  rateDate: string;
  rate: number;
  source: string;
  fetchedAt: string;
  rawPayload?: ExchangeRateRawPayload;
  createdAt: string;
  updatedAt: string;
}

export interface SyncExchangeRateRequest {
  date?: string;
}

// ---- Quota ----

export interface TenantQuota {
  id: string;
  tenantId: string;
  maxUsers: number;
  maxInstances: number;
  maxRunningInstances: number;
  /** 每月周期起始日；例如 6 日对应 08-06 至 09-05，短月不存在该日期时使用月末。 */
  billingCycleDay: number;
  monthlyTokenLimit: number;
  monthlyCostLimitCents: number;
  /** 全员成员默认月度 Token 上限，0 表示无上限；保存后同步为成员当前有效额度，后续以最后保存为准。 */
  memberMonthlyTokenLimit: number;
  /** 全员成员默认月度费用上限（分），0 表示无上限；保存后同步为成员当前有效额度，后续以最后保存为准。 */
  memberMonthlyCostLimitCents: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateTenantQuotaRequest {
  maxUsers?: number;
  maxInstances?: number;
  maxRunningInstances?: number;
  billingCycleDay?: number;
  monthlyTokenLimit?: number;
  monthlyCostLimitCents?: number;
  memberMonthlyTokenLimit?: number;
  memberMonthlyCostLimitCents?: number;
  reason?: string;
  acknowledged?: boolean;
}

export type AccountQuota = {
  accountId?: string;
  fundingSource?: { kind: 'enterprise' | 'account'; ownerId: string };
  tenantId: string;
  tenantName: string;
  kind: 'personal' | 'organization' | 'team';
} & (
  | { status: 'available'; quota: MonthlyQuota }
  | {
      status: 'not_configured' | 'unavailable' | 'authentication_required';
    }
);

export interface MonthlyQuota {
  accountId?: string;
  fundingSource?: { kind: 'enterprise' | 'account'; ownerId: string };
  reservedTokens?: string;
  reservedCost?: string;
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  month: string;
  billingPeriod?: UsageBillingPeriod;
  tokenLimit: number;
  costLimitCents: number;
  usedTokens: number;
  usedCostCents: number;
}

export type OveragePolicy = 'notify' | 'limit' | 'block' | 'approve';

export interface QuotaPolicy {
  id: string;
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  tokenLimit: number;
  costLimitYuan: number;
  costLimitCents: number;
  warningThresholds: number[];
  overagePolicy: OveragePolicy;
  temporaryAllowanceTokens: number;
  temporaryAllowanceCostYuan: number;
  temporaryAllowanceCostCents: number;
  status: string;
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertQuotaPolicyRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  tokenLimit?: number;
  costLimitYuan?: number;
  costLimitCents?: number;
  warningThresholds?: number[];
  overagePolicy?: OveragePolicy;
  temporaryAllowanceTokens?: number;
  temporaryAllowanceCostYuan?: number;
  temporaryAllowanceCostCents?: number;
  status?: string;
}

export interface QuotaUsageResetRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  month?: string;
  reason?: string;
  acknowledged?: boolean;
}

export interface QuotaRisk {
  tenantId: string;
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId: string;
  subjectLabel: string;
  month: string;
  tokenLimit: number;
  costLimitCents: number;
  usedTokens: number;
  usedCostCents: number;
  tokenPercent: number;
  costPercent: number;
  triggeredLevel: number;
  overagePolicy: OveragePolicy;
  primarySource: 'tokens' | 'cost';
  recommendedAction: string;
}

export interface QuotaActionRequest {
  subjectType: 'tenant' | 'team' | 'user' | 'account';
  subjectId?: string;
  action: string;
  detail?: QuotaActionDetail;
}

// ---- Observability ----

export type ObservabilityScope = 'platform' | 'tenant';

export interface ObservabilitySummary {
  scope: ObservabilityScope;
  generatedAt: string;
  healthScore: ObservabilityHealthScore;
  lifecycleSteps: ObservabilityLifecycleStep[];
  prometheus: PrometheusIntegration;
  capacity: ObservabilityCapacity;
  resourceWatermarks: ResourceWatermark[];
  profiles: ResourceProfileUsage[];
  topTenants?: ObservabilityAttribution[];
  topUsers?: ObservabilityAttribution[];
  topInstances: InstanceAttribution[];
  hostMetrics: HostMetric[];
  containerMetrics: ContainerMetric[];
  trends: ObservabilityTrendPoint[];
  queue: ObservabilityQueueItem[];
  alerts: ObservabilityAlert[];
  riskTodos: ObservabilityRiskTodo[];
  governanceRecommendations: GovernanceRecommendation[];
  notificationChannels: NotificationChannel[];
  notificationChannelTypes: NotificationChannelType[];
}

export interface ObservabilityHealthScore {
  score: number;
  label: string;
  tone: 'green' | 'orange' | 'red';
  reasons: string[];
  source: string;
}

export interface ObservabilityLifecycleStep {
  key: string;
  title: string;
  detail: string;
  status: 'done' | 'active' | 'warning';
  to: string;
  source: string;
}

export interface ObservabilityRiskTodo {
  key: string;
  title: string;
  reason: string;
  evidence: string;
  suggestedAction: string;
  severity: 'critical' | 'warning' | 'info';
  status: 'open' | 'processing' | 'review' | 'closed';
  domain: 'observability' | 'capacity' | 'usage' | 'audit';
  owner: string;
  impact: string;
  slaSeconds: number;
  createdAt?: string;
  source: string;
  alertKey?: string;
}

export interface PrometheusIntegration {
  metricsEnabled: boolean;
  alertingMode: string;
  prometheusBaseUrl: string;
  alertmanagerBaseUrl: string;
  metricsScrapePath: string;
  runtimeProvider: string;
  runtimeClusterName: string;
  runtimeNamespace: string;
  dataSource: string;
  metricNames: string[];
}

export interface ObservabilityCapacity {
  activeUsers: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
  containerCount: number;
  nodeCount: number;
  onlineNodeCount: number;
  runningCapacity: number;
  remainingRunningCapacity: number;
  runningPercent: number;
  cpuUnitsRunning: number;
  cpuUnitsRequested: number;
  cpuUnitsTotal: number;
  cpuUnitsRemaining: number;
  memoryMbRunning: number;
  memoryMbRequested: number;
  memoryMbTotal: number;
  memoryMbRemaining: number;
  diskGbRequested: number;
  estimatedAdditionalSmallInstances: number;
  source: string;
}

export interface ResourceWatermark {
  key: string;
  label: string;
  used: number;
  limit: number;
  percent: number;
  unit: string;
  source: string;
}

export interface ResourceProfileUsage {
  code: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
}

export interface ObservabilityAttribution {
  id: string;
  label: string;
  tenantId?: string;
  tenantName?: string;
  activeUsers: number;
  totalInstances: number;
  runningInstances: number;
  queuedInstances: number;
  unhealthyInstances: number;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  riskScore: number;
}

export interface InstanceAttribution {
  id: string;
  tenantId: string;
  tenantName?: string;
  ownerUserId: string;
  ownerLabel: string;
  resourceProfile: string;
  desiredState: string;
  scheduleStatus: string;
  observedState: string;
  containerId?: string;
  routeStatus?: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  riskScore: number;
  updatedAt: string;
}

export interface ObservabilityQueueItem {
  id: string;
  tenantId: string;
  tenantName?: string;
  instanceId: string;
  ownerUserId?: string;
  ownerLabel?: string;
  resourceProfile?: string;
  reason: string;
  priority: number;
  status: string;
  waitSeconds: number;
  createdAt: string;
}

export interface ContainerMetric {
  tenantId: string;
  tenantName?: string;
  ownerUserId?: string;
  ownerLabel?: string;
  hostId?: string;
  hostName?: string;
  instanceId: string;
  containerId: string;
  cpuUsageRatio: number;
  memoryUsageBytes: number;
  diskUsageBytes: number;
  networkRxBytes: number;
  networkTxBytes: number;
  restartsTotal: number;
  oomTotal: number;
  healthStatus: string;
  updatedAt: string;
  source: string;
}

export interface HostMetric {
  id: string;
  name: string;
  status: string;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  networkRxBytes: number;
  networkTxBytes: number;
  load1: number;
  runningContainers: number;
  agentInstances: number;
  capacitySlots: number;
  updatedAt: string;
  source: string;
}

export interface ObservabilityTrendPoint {
  timestamp: string;
  runningInstances: number;
  queuedInstances: number;
  cpuPercent: number;
  memoryPercent: number;
  activeUsers: number;
  source: string;
}

export interface ObservabilityAlert {
  key: string;
  severity: 'critical' | 'warning' | 'info';
  status: string;
  title: string;
  description: string;
  source: string;
  resourceType: string;
  resourceId?: string;
  suggestedAction: string;
  createdAt: string;
}

export interface GovernanceRecommendation {
  key: string;
  priority: string;
  title: string;
  description: string;
  action: string;
  reason: string;
}

export interface NotificationChannelType {
  type: 'dingtalk' | 'wecom' | 'feishu' | 'webhook' | 'email';
  label: string;
  description: string;
}

export interface NotificationChannel {
  id: string;
  scope: ObservabilityScope;
  tenantId?: string;
  type: NotificationChannelType['type'];
  name: string;
  targetHint: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertNotificationChannelRequest {
  name?: string;
  targetHint?: string;
  enabled?: boolean;
}

export interface ObservabilityAlertActionRequest {
  action: 'acknowledge' | 'close' | 'note' | 'silence' | 'test_rule' | 'assign';
  note?: string;
  payload?: ObservabilityActionPayload;
}

export interface OpsMetric {
  key: string;
  label: string;
  value: string;
  unit?: string;
  tone: string;
  meta: string;
}

export interface OpsInstancesRuntimePage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  runtimeTabs: OpsRuntimeTab[];
  instances: OpsInstanceRow[];
  events: OpsRuntimeEvent[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsRuntimeTab {
  key: string;
  label: string;
  count: number;
}

export interface OpsInstanceRow {
  id: string;
  tenantId: string;
  tenantName?: string;
  ownerUserId: string;
  ownerLabel: string;
  agentName: string;
  runtime: string;
  runtimeProvider: string;
  image: string;
  resourceProfile: string;
  desiredState: string;
  scheduleStatus: string;
  observedState: string;
  statusTone: string;
  stableUrl: string;
  containerId?: string;
  containerName?: string;
  routeStatus?: string;
  targetUrl?: string;
  cpuUnits: number;
  memoryMb: number;
  diskGb: number;
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  dataVolumeName: string;
  mountedSecrets: OpsSecretRef[];
  networkPolicy: OpsNetworkPolicy;
  eventCount: number;
  auditCount: number;
  alertKey?: string;
  lastActiveAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OpsSecretRef {
  name: string;
  status: string;
  source: string;
}

export interface OpsNetworkPolicy {
  egressMode: string;
  privateCidr: string;
  allowedPorts: string[];
}

export interface OpsCapacitySchedulingPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  capacity: ObservabilityCapacity;
  profiles: ResourceProfileUsage[];
  nodePools: OpsNodePool[];
  heatmap: OpsCapacityHeatmapCell[];
  queue: ObservabilityQueueItem[];
  simulation: OpsSchedulingSimulation;
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsNodePool {
  id: string;
  name: string;
  region: string;
  runtimeProvider: string;
  nodeCount: number;
  onlineNodeCount: number;
  cpuUnitsTotal: number;
  cpuUnitsUsed: number;
  memoryMbTotal: number;
  memoryMbUsed: number;
  gpuTotal: number;
  gpuUsed: number;
  pressurePercent: number;
  pressureLevel: string;
  status: string;
  availableProfiles: string[];
  updatedAt: string;
}

export interface OpsCapacityHeatmapCell {
  nodePoolId: string;
  nodePool: string;
  resource: string;
  slot: string;
  used: number;
  limit: number;
  percent: number;
  tone: string;
  label: string;
}

export interface OpsSchedulingSimulation {
  subject: string;
  candidateNodes: OpsSchedulingCandidateNode[];
  admissionChecks: OpsSchedulingAdmissionCheck[];
  suggestedActions: string[];
}

export interface OpsSchedulingCandidateNode {
  id: string;
  name: string;
  matchPercent: number;
  availableCpu: number;
  availableMemoryMb: number;
  status: string;
}

export interface OpsSchedulingAdmissionCheck {
  key: string;
  label: string;
  status: string;
  detail: string;
}

export interface OpsObservabilityAlertsPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  summary: ObservabilitySummary;
  alerts: ObservabilityAlert[];
  alertActions: OpsAlertAction[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsAlertAction {
  id: string;
  scope: ObservabilityScope;
  tenantId?: string;
  alertKey: string;
  action: string;
  note: string;
  actorId?: string;
  actorEmail?: string;
  payload?: OpsPayload;
  createdAt: string;
}

export interface OpsRuntimeEventsPage {
  scope: ObservabilityScope;
  generatedAt: string;
  metrics: OpsMetric[];
  events: OpsRuntimeEvent[];
  correlation: OpsCorrelationEdge[];
  auditTrail: OpsAuditTrailRow[];
}

export interface OpsRuntimeEvent {
  id: string;
  tenantId?: string;
  tenantName?: string;
  event: string;
  eventType: string;
  level: string;
  source: string;
  resourceType: string;
  resourceId?: string;
  resourceName?: string;
  requestId?: string;
  traceId?: string;
  alertKey?: string;
  auditId?: string;
  message: string;
  payload?: OpsPayload;
  payloadRedacted: boolean;
  createdAt: string;
}

export interface OpsCorrelationEdge {
  from: string;
  to: string;
  label: string;
  tone: string;
}

export interface OpsAuditTrailRow {
  id: string;
  tenantId?: string;
  actorId?: string;
  actorEmail?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  payload?: AuditPayload;
  createdAt: string;
}

export interface OpsActionRequest {
  action: string;
  resourceId?: string;
  reason?: string;
  acknowledged?: boolean;
  payload?: OpsPayload;
}

export interface OpsActionResult {
  status: string;
  action: string;
  resourceId?: string;
  audit: string;
  warnings?: string[];
  expiresAt?: string;
  payload?: OpsPayload;
}

// ---- Audit ----

export interface AuditEntry {
  id: string;
  tenantId?: string;
  actorId?: string;
  actorEmail?: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  detail?: string;
  payload?: AuditPayload;
  createdAt: string;
}

export interface AuditQueryParams {
  id?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  limit?: number;
}

// ---- WebSearch gateway ----
// ---- WebSearch ----

export type WebSearchProviderKind = 'duckduckgo' | 'serpapi' | 'bing';

export interface WebSearchACLPolicy {
  internetBlacklist: string[];
  internalWhitelist: string[];
}

export interface WebSearchTenantPolicy extends WebSearchACLPolicy {
  providerKind: WebSearchProviderKind;
  providerEnabled: boolean;
  hasProviderCredential: boolean;
  providerCredentialPreview: string;
  userRateLimitPerMinute: number;
  tenantRateLimitPerMinute: number;
  siemWebhookUrl: string;
}

export interface WebSearchSecurityModule {
  name: string;
  displayName: string;
  enabled: boolean;
  phase: string;
}

export interface WebSearchOverview {
  modules: WebSearchSecurityModule[];
}

export interface UpdateWebSearchPolicyRequest {
  internetBlacklist: string[];
  internalWhitelist: string[];
  providerKind: WebSearchProviderKind;
  providerEnabled?: boolean;
  providerApiKey?: string;
  clearProviderApiKey?: boolean;
  userRateLimitPerMinute: number;
  tenantRateLimitPerMinute: number;
  siemWebhookUrl: string;
}

export interface SandboxSummary {
  id: string;
  tenantId: string;
  ownerUserId: string;
  templateId: string;
  desiredPowerState: string;
  desiredGeneration: number;
  desiredRevisionId: string;
  appliedGeneration: number;
  appliedRevisionId?: string | null;
  observedGeneration: number;
  observedRevisionId?: string | null;
  activeOperationId?: string | null;
  placementId?: string | null;
  routeGeneration: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxCondition {
  id: string;
  type: string;
  status: string;
  reasonCode: string;
  message: string;
  observedGeneration: number;
  observedRevisionId: string;
  lastTransitionAt: string;
}

export interface SandboxOperationSummary {
  id: string;
  sandboxId: string;
  type: string;
  phase: string;
  attempt: number;
  reasonCode: string;
  errorSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxDetail {
  sandbox: SandboxSummary;
  activeOperation?: SandboxOperationSummary | null;
  conditions: SandboxCondition[];
}

export interface SandboxFleetPage {
  items: SandboxDetail[];
  nextCursor?: string;
}

export interface SandboxDiagnosisFinding {
  id: string;
  sandboxId: string;
  severity: string;
  scope: string;
  reasonCode: string;
  summary: string;
  repairability: string;
  recommendedAction: string;
  dataImpact: string;
  trafficImpact: string;
  securityImpact: string;
}

export interface SandboxDiagnosticBundle {
  id: string;
  tenantId: string;
  sandboxId: string;
  desiredGeneration: number;
  observedGeneration: number;
  desiredRevisionId: string;
  observedRevisionId: string;
  findings: SandboxDiagnosisFinding[];
  redacted: boolean;
  createdAt: string;
}

export interface SandboxRepairPreview {
  planId: string;
  sandboxId: string;
  scope: string;
  allowed: boolean;
  reasonCode: string;
  requiresReview: boolean;
  dataImpact: string;
  trafficImpact: string;
  deletesDataRef: boolean;
}

export interface SandboxFleetOperationPlan {
  id: string;
  tenantId: string;
  mode: string;
  affectedCount: number;
  canaryCount: number;
  waveSize: number;
  failureThreshold: number;
  paused: boolean;
  reasonCode: string;
  impactSummary: string;
  requiresApproval: boolean;
  createdAt: string;
}

export interface WorkspaceSandboxStatus {
  tenantId: string;
  ownerUserId: string;
  sandboxId?: string | null;
  state: string;
  desiredPowerState?: string | null;
  desiredGeneration?: number | null;
  observedGeneration?: number | null;
  desiredRevisionId?: string | null;
  observedRevisionId?: string | null;
  activeOperationId?: string | null;
  reasonCode?: string | null;
}

export type WorkflowExecutionStatus =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'suspended'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'dead_letter';

export interface TriggerWorkflowExecutionRequest {
  runtimeRevisionId: string;
  triggerId: string;
  kind: 'manual' | 'http' | 'schedule' | 'event' | 'queue' | 'webhook' | 'agent_call';
  deliveryKey: string;
  payload: PlatformJsonValue;
}

export interface SignalWorkflowExecutionRequest {
  /** Optional inline signal value; digest must match its canonical JSON. */
  payload?: PlatformJsonObject;
  waitSubscriptionId: string;
  signalKey: string;
  signalDigest: string;
  expectedVersion: number;
}

export interface AnswerWorkflowQuestionRequest {
  waitSubscriptionId: string;
  answer: string;
  expectedVersion: number;
}

export interface DecideWorkflowHumanTaskRequest {
  approved: boolean;
  decisionKey: string;
  decisionDigest: string;
  expectedVersion: number;
}

export interface WorkflowExecutionView {
  id: string;
  /** The actual runtime Session, when readable by the current actor. */
  sessionId?: string;
  tenantId: string;
  deliveryId: string;
  runtimeRevisionId: string;
  runtimeRevisionDigest: string;
  workflowPlanDigest: string;
  rootExecutionId: string;
  parentExecutionId?: string;
  parentNodeRunId?: string;
  depth: number;
  status: WorkflowExecutionStatus;
  deadline: string;
  cancelRequestedAt?: string | null;
  failureCode: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  created?: boolean;
  deliveryKey?: string;
}

export type AgentExecutionStatus =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'dead_letter';

export type CollaborationRunStatus =
  | 'received'
  | 'planning'
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'waiting_input'
  | 'pausing'
  | 'paused'
  | 'interrupting'
  | 'interrupted'
  | 'cancelling'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'cancelled';

export type CollaborationRunLifecycle = 'active' | 'waiting' | 'terminal';

export type CollaborationRunAction = 'pause' | 'continue' | 'cancel' | 'retry' | 'resume';

export interface CollaborationRunPresentationView {
  lifecycle: CollaborationRunLifecycle;
  stage: number;
  label: string;
  detail: string;
  activity: string;
  tone: string;
  allowedActions: CollaborationRunAction[];
}

export interface CollaborationRunFailureView {
  code: string;
  stage: string;
  message: string;
  retryable: boolean;
  attempt?: number;
  maxAttempts?: number;
  occurredAt: string;
}

export interface CollaborationRunRetryView {
  attempt: number;
  maxAttempts: number;
  nextAttemptAt: string;
}

export type CollaborationRunStrategy =
  'direct' | 'supervisor' | 'pipeline' | 'parallel' | 'debate' | 'adaptive';

export interface CollaborationRunStepView {
  id: string;
  role: 'delegate' | 'review' | 'synthesize';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
  agentName: string;
  attempt: number;
  dependsOn: string[];
  /** Safe durable failure; absent on older snapshots. Never contains provider errors. */
  failure?: Pick<CollaborationRunFailureView, 'code' | 'message'>;
  /** Agent output exactly as returned for this step. */
  output?: PlatformJsonValue;
  /** Message-surface provider reasoning and assistant answer chunks in cursor order. */
  outputDeltas?: CollaborationRunOutputDeltaView[];
  /** Convergence quality once the step's Agent succeeded; degraded marks a forced-synthesis answer. */
  completeness?: 'full' | 'degraded';
  /** The step Agent's folded billed usage (per-agent level). */
  usage?: CollaborationRunStepUsageView;
  /** Present only for platform-developed Agents with observable internal execution. */
  agentLoop?: CollaborationRunInnerLoopView;
}

export interface CollaborationRunOutputDeltaView {
  sequence: number;
  /** message is native host prose; legacy planning answer deltas are private control data. */
  kind: 'reasoning' | 'answer' | 'message';
  turn: number;
  text: string;
  createdAt: string;
}

/** Per-agent (L1) usage: one step's folded billed share. */
export interface CollaborationRunStepUsageView {
  tokens: number;
  costMicros: number;
}

/** Per-Run usage: the folded execution ledger. */
export interface CollaborationRunUsageView {
  tokens: number;
  /** Added by the detailed usage ledger; absent only on legacy cached snapshots. */
  promptTokens?: number;
  completionTokens?: number;
  cacheHitTokens?: number;
  costMicros: number;
  maxTokens: number;
  maxCostMicros: number;
  handoffs: number;
  replans: number;
}

/** Per-call (L0) usage: one model call's billed split. */
export interface CollaborationRunCallUsageView {
  promptTokens: number;
  completionTokens: number;
  cacheHitTokens?: number;
  costMicros: number;
}

export interface CollaborationRunProcessAttributionView {
  name: string;
  vendor: string;
  version: string;
  homepage?: string;
}

export interface CollaborationRunProcessCopyKeyView {
  contractId: string;
  contractVersion: string;
  method: string;
  status: string;
}

export interface CollaborationRunProcessFailureView {
  code: string;
  retryable: boolean;
  /** Diagnostic data only; clients must not promote it to conversation copy. */
  detail?: string;
}

/** Lossless Harness process data. Copy is admitted declaration data, not a message body. */
export interface CollaborationRunProcessView {
  attribution: CollaborationRunProcessAttributionView;
  method: string;
  status: string;
  copyKey: CollaborationRunProcessCopyKeyView;
  copy?: Record<string, string>;
  failure?: CollaborationRunProcessFailureView;
  /** Numeric work reported by this invocation. A zero total means unknown. */
  progress?: { completed: number; total: number };
}

/** Per-Collaboration usage: summed billed usage of its terminal Runs. */
export interface CollaborationUsageView {
  collaborationId: string;
  tokens: number;
  /** Added by the detailed usage ledger; absent only on legacy cached responses. */
  promptTokens?: number;
  completionTokens?: number;
  cacheHitTokens?: number;
  costMicros: number;
  runsCount: number;
}

export interface CollaborationRunInnerLoopView {
  status: CollaborationRunStepView['status'];
  turns: CollaborationRunInnerTurnView[];
}

export interface CollaborationRunInnerTurnView {
  number: number;
  steps: CollaborationRunActivityView[];
}

export interface CollaborationRunActivityWindowView {
  /** Monotonic reset generation for snapshot/event convergence. */
  epoch: number;
  /** Number of visible activities retained in the hot projection. */
  retained: number;
  /** Older safe activity history is available from the paged trace surface. */
  hasEarlier: boolean;
  /** Opaque initial cursor that skips the retained hot window. */
  historyCursor?: string;
}

export interface CollaborationRunActivityHistoryItemView {
  eventSequence: number;
  epoch: number;
  scope?: 'run' | 'step';
  stepId?: string;
  turn?: number;
  sequence?: number;
  activity: CollaborationRunActivityView;
  occurredAt: string;
}

export interface CollaborationRunActivityHistoryPageView {
  activities: CollaborationRunActivityHistoryItemView[];
  nextBefore: number;
  hasMore: boolean;
}

/** User-safe operational activity for trace and incremental execution surfaces. */
export interface CollaborationActivityDetail {
  label: string;
  items: Array<Array<{ label: string; text: string; url?: string }>>;
}

export interface CollaborationRunActivityView {
  /** Bounded fields selected by the admitted plugin display declaration. */
  details?: CollaborationActivityDetail[];
  scope?: 'run' | 'step';
  /** Opaque attachment lifetime shared by invocation and cleanup activities. */
  usageId?: string;
  lifecycle?: PluginLifecycleActivityView;
  /** Stable opaque identity shared by snapshots and incremental activity events. */
  activityId?: string;
  /** Stable opaque identity of the owning orchestration step. */
  parentActivityId?: string;
  /** Monotonic public projection revision when an activity is projected. */
  revision?: number;
  kind: 'analysis' | 'skill' | 'tool' | 'plugin' | 'workflow' | 'artifact';
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  /** Stable one-based order within the owning turn when ordering is available. */
  sequence?: number;
  /** Public binding/workflow/service identifier for the observable action. */
  subject?: string;
  /** Public allow-listed operation name; request arguments are never exposed. */
  operation?: string;
  /** Server-owned title from the immutable Plugin plan revision. */
  title?: string;
  /** Declarative result surfaces admitted with this exact Plugin call. */
  surfaces?: Array<'card' | 'form' | 'table' | 'link' | 'artifact'>;
  /** Child workflow execution triggered by this workflow activity, if any. */
  workflowExecutionId?: string;
  /** Status of the linked child workflow execution at observation time. */
  workflowExecutionStatus?: WorkflowExecutionStatusView;
  /** Model or operation output exactly as observed for this step. */
  output?: PlatformJsonValue;
  /** Per-call billed usage; present on model-call activities only. */
  usage?: CollaborationRunCallUsageView;
  /** Typed Harness process row; rendered from Attribution + predeclared CopyKey lookup. */
  process?: CollaborationRunProcessView;
  startedAt?: string;
  completedAt?: string;
}

export interface PluginLifecycleActivityView {
  usageId: string;
  action: 'attach' | 'detach' | 'revoke' | 'dispose';
  phase:
    | 'requested'
    | 'preparing'
    | 'waiting_boundary'
    | 'active'
    | 'quiescing'
    | 'draining'
    | 'released'
    | 'revoked'
    | 'stopping'
    | 'disposed'
    | 'rejected';
  settlement: 'pending' | 'attention_required' | 'confirmed';
  reason: 'user_request' | 'execution_end' | 'policy' | 'security';
  attentionCode?:
    | 'cancel_unconfirmed'
    | 'cleanup_timeout'
    | 'authority_unavailable'
    | 'confirmation_invalid'
    | '';
  transitions: Array<{
    revision: number;
    phase: PluginLifecycleActivityView['phase'];
    settlement: PluginLifecycleActivityView['settlement'];
    occurredAt: string;
  }>;
}

export interface CollaborationRunGoal {
  id: string;
  title: string;
  outcome: string;
  successCriteria: string[];
}

export interface CollaborationRunApprovalActionView {
  label: string;
  decisionKey: string;
  decisionDigest: string;
}

export interface CollaborationRunApprovalRequestView {
  type: 'approval_request';
  status: 'pending';
  interactionId: string;
  title: string;
  description: string;
  risk?: string;
  scope?: 'operation' | 'run';
  stepId?: string;
  review?: {
    operation: string;
    target?: string;
    preview?: string;
    previewTruncated?: boolean;
  };
  details: Array<{ label: string; value: string }>;
  expectedVersion: number;
  approve: CollaborationRunApprovalActionView;
  reject: CollaborationRunApprovalActionView;
}

export interface DecideCollaborationRunApprovalRequest {
  interactionId: string;
  approved: boolean;
  decisionKey: string;
  decisionDigest: string;
  expectedVersion: number;
}

export interface CollaborationRunInputRequestView {
  type: 'input_request';
  status: 'pending';
  interactionId: string;
  stepId: string;
  agentName: string;
  prompt: string;
  options: string[];
  selectionMode?: 'single' | 'multiple';
  description?: string;
  allowOther?: boolean;
  expectedVersion: number;
  /** Original persisted question time, independent of later run updates. */
  requestedAt?: string;
  deadline: string;
}

export interface ProvideCollaborationRunInputRequest {
  result?: HumanInputResult;
  interactionId: string;
  answer: string;
  expectedVersion: number;
  attachmentIds?: string[];
  source?: 'composer' | 'form';
  userMessage?: string;
  grants?: CollaborationGrant[];
}

export interface HumanInputResult {
  version: '1';
  schemaId: string;
  answers: Record<
    string,
    {
      value?: string | string[];
      other?: string;
      note?: string;
      unavailable?: boolean;
    }
  >;
}

export interface CollaborationRunInputResultView {
  interactionId: string;
  prompt: string;
  answer: string;
  result?: HumanInputResult;
  /** Durable identity of the user who submitted the answer. */
  answeredBy?: string;
  requestedAt: string;
  completedAt: string;
}

/** Settled information-collection receipt projected as readonly history (spec 6.1). */
export interface CollaborationInputHistoryView {
  interactionId: string;
  /** Empty for Host-initiated information collection. */
  stepId: string;
  agentName: string;
  prompt: string;
  options: string[];
  answer: string;
  answeredBy: string;
  requestedAt: string;
  answeredAt: string;
  state: 'submitted' | 'expired' | 'cancelled';
}

/** Decided approval projected as readonly history; the request snapshot is preserved as answered. */
export interface CollaborationApprovalHistoryView {
  type: 'approval_request';
  interactionId: string;
  status: 'approved' | 'rejected';
  scope: 'run' | 'operation';
  stepId: string;
  title: string;
  description: string;
  risk?: string;
  details: Array<{ label: string; value: string }>;
  review?: {
    operation: string;
    target?: string;
    preview?: string;
    previewTruncated?: boolean;
  };
  /** The decision only; approval does not assert the operation succeeded. */
  approved: boolean;
  decidedBy: string;
  decidedAt?: string;
}

export interface AgentAttachmentView {
  nativeInputReady?: boolean;
  textExtractionStatus?: 'ready' | 'failed' | 'not_required';
  id: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
  contentDigest: string;
  parseDigest?: string;
  storedCharacters?: number;
  extractedCharacters: number;
  truncated: boolean;
  status: 'pending' | 'ready' | 'partial' | 'failed';
  parseDiagnostic?: string;
  parseRoute?: string;
  preview?: string;
  content?: string;
  createdAt: string;
}

export interface AgentAttachmentTextWindow {
  id: string;
  contentDigest: string;
  parseDigest: string;
  parseStatus: AgentAttachmentView['status'];
  extractedCharacters: number;
  storedCharacters: number;
  sourceTruncated: boolean;
  offset: number;
  nextOffset: number;
  /** Not produced by the server — the wire signals the end via nextOffset 0. */
  hasMore?: boolean;
  content: string;
}

export type CollaborationMode = 'adaptive' | 'focused' | 'parallel';
export type CollaborationPurpose = 'general' | 'conversion' | 'automation';

export interface CollaborationRunUserInputView {
  id: string;
  content: string;
  source: 'composer' | 'form' | 'meeting_transcript' | 'meeting_end';
  createdAt: string;
  attachments?: AgentAttachmentView[];
}

export interface CollaborationRunPreparationStageView {
  sequence: number;
  stage: 'capabilities' | 'runtime' | 'context' | 'model' | 'waiting_model' | 'ready';
  createdAt: string;
}

/** Historical document evidence, retained independently of the optional trace window. */
export interface CollaborationDocumentReceiptView {
  activityId: string;
  revision: number;
  documentId: string;
  version: number;
  digest: string;
  format: 'docx' | 'pptx' | 'xlsx' | 'pdf';
  name: string;
  attachmentId?: string;
  sizeBytes?: number;
}

export interface CollaborationEventWaitView {
  id: string;
  matterId: string;
  objectType: 'test_result' | 'document_version';
  objectRef: string;
  expectedCondition: string;
  state:
    | 'pending'
    | 'paused'
    | 'cancelling'
    | 'satisfied'
    | 'cancelled'
    | 'expired'
    | 'invalidated'
    | 'unmet'
    | 'interrupted';
  label: string;
  detail: string;
  startedAt: string;
  deadline?: string;
  completedAt?: string;
  receipt?: string;
}

export interface CollaborationRunView {
  runtimeMode?: import('./runtimeModes').RuntimeModeView;
  /** Exact completed-agent output and the durable receipt at the orchestration boundary. */
  deliveries?: Array<{
    stepId: string;
    agentName: string;
    output: PlatformJsonValue;
    receivedByHost: boolean;
    attachments?: AgentAttachmentView[];
  }>;
  /** Durable requirement reviews, distinct from step execution success. */
  goalProgress?: CollaborationGoalProgressView;
  /** Run-scoped lifecycle activity; never model output or a fabricated step. */
  activities?: CollaborationRunActivityView[];
  /** Complete document references from the durable execution fold, not current document state. */
  documentReceipts?: CollaborationDocumentReceiptView[];
  /** Ordered condition waits and sealed terminal receipts from the original Run. */
  eventWaits?: CollaborationEventWaitView[];
  collaborationId: string;
  threadId?: string;
  runId: string;
  /** Present on collaboration-history projections. */
  message?: string;
  goal: CollaborationRunGoal;
  status: CollaborationRunStatus;
  /** Server-owned product state; clients render it instead of deriving a second state machine. */
  presentation: CollaborationRunPresentationView;
  strategy: CollaborationRunStrategy;
  /** Effective built-in Orchestrator preset; omitted only by historical callers. */
  collaborationMode?: CollaborationMode;
  /** Effective operation-confirmation policy sealed with this Run. */
  permissionMode?: 'always_ask' | 'on_demand' | 'full_access';
  /** User model preferences sealed with this run, restored when reopening a collaboration. */
  modelPreference?: string;
  thinkingEffort?: 'low' | 'standard' | 'high';
  speedPreference?: 'fast' | 'balanced' | 'stable';
  modelParameters?: Record<string, ModelParameterValue>;
  modelParameterProfileRevision?: string;
  /** Immutable Plugin combination admitted for this collaboration run. */
  plugins?: PluginCombinationView;
  capabilityMode?: 'auto' | 'manual' | '';
  /** User selections, separate from automatically discovered execution tools. */
  requestedPlugins?: PluginCombinationView;
  /** Working matter identity only; new turns resolve current facts and access. */
  matterSelection?: MatterRunContextRequest | null;
  /** Current durable plan revision; increments after a successful replan. */
  planRevision?: number;
  /** Bounded hot activity projection; direct Runs may omit it. */
  activityWindow?: CollaborationRunActivityWindowView;
  /** Server-verified Office results for this Run, including calls outside the hot trace window. */
  officeEvidence?: {
    totalCalls: number;
    truncated: boolean;
    receipts: Array<{
      callId: string;
      operation: string;
      documentId: string;
      version: number;
      digest: string;
      format: string;
    }>;
  };
  steps: CollaborationRunStepView[];
  /** Owner-scoped file metadata; parsed content is loaded only for preview/model context. */
  attachments?: AgentAttachmentView[];
  /** User messages applied at model boundaries inside this Run. */
  userInputs?: CollaborationRunUserInputView[];
  /** Planning-model reasoning chunks received through Collaboration Runtime. */
  planningOutputDeltas?: CollaborationRunOutputDeltaView[];
  /** Observed startup work, restored from the same durable events as the live channel. */
  preparationStages?: CollaborationRunPreparationStageView[];
  result?: PlatformJsonValue;
  /** User-safe durable failure projection for retry and terminal error UI. */
  failure?: CollaborationRunFailureView;
  /** Present while the backend has scheduled another planning attempt. */
  retry?: CollaborationRunRetryView;
  /** Durable owner-scoped execution gate; absent after a decision. */
  approvalRequest?: CollaborationRunApprovalRequestView;
  /** Present only while an inner Workflow Question is durably waiting. */
  inputRequests?: CollaborationRunInputRequestView[];
  inputResults?: CollaborationRunInputResultView[];
  /** Settled information-collection receipts; readonly history after the pending wait disappears. */
  inputHistory?: CollaborationInputHistoryView[];
  /** Decided approvals with their user-safe request snapshots. */
  approvalHistory?: CollaborationApprovalHistoryView[];
  usage: CollaborationRunUsageView;
  createdAt: string;
  updatedAt: string;
  /** Set once the owner requested cancellation. */
  cancelRequestedAt?: string;
  /** Effective hard deadline after any fully-paused interval has been restored. */
  deadline?: string;
  /** Set as soon as the cooperative dispatch gate closes. */
  pauseRequestedAt?: string;
  /** Set only after every already-dispatched child reached a durable safe boundary. */
  pausedAt?: string;
  /** Auditable sum of fully-paused wall time; draining time is excluded. */
  totalPausedMillis?: number;
}

export interface CollaborationGoalTaskView {
  id: string;
  revision: number;
  objective: string;
  criteria: string[];
  dependsOn: string[];
  assignee: string;
  state: 'queued' | 'running' | 'verifying' | 'accepted' | 'blocked' | 'cancelled';
  attempt: number;
}

export interface CollaborationGoalProgressView {
  id: string;
  /** Exact runtime that wrote this checkpoint; distinct from the collaboration run. */
  sourceRunId?: string;
  revision: number;
  version: number;
  state: 'active' | 'waiting_user' | 'paused' | 'blocked' | 'completed' | 'cancelled';
  title: string;
  tasks: CollaborationGoalTaskView[];
  accepted: number;
  total: number;
  artifactRequired: boolean;
  checks: number;
  verificationScope: string;
}

export interface CollaborationRunHistoryItemView extends CollaborationRunView {
  message: string;
}

export interface CollaborationRunHistoryCursor {
  createdAt: string;
  runId: string;
}

export interface CollaborationStateView {
  collaborationId: string;
  title?: string;
  mainThreadId?: string;
  purpose: CollaborationPurpose;
  triggerKind: 'interactive' | 'manual' | 'schedule' | 'event' | 'webhook' | 'api';
  triggerId: string;
  executionMode: 'interactive' | 'background';
  runs: CollaborationRunHistoryItemView[];
  hasMoreRuns?: boolean;
  nextRunCursor?: CollaborationRunHistoryCursor;
  createdAt: string;
  updatedAt: string;
}

/** Lightweight collaborator-scoped Collaboration projection; full Runs load on selection. */
export interface CollaborationSummaryView {
  collaborationId: string;
  mainThreadId?: string;
  purpose: CollaborationPurpose;
  triggerKind: CollaborationStateView['triggerKind'];
  triggerId: string;
  executionMode: CollaborationStateView['executionMode'];
  title: string;
  /** Latest user message, independent of the collaboration's generated title. */
  message?: string;
  goal: CollaborationRunGoal;
  status: CollaborationRunStatus;
  latestRunId: string;
  /** Passive condition wait from the latest Run's durable projection. */
  waitingForEvent?: boolean;
  agentId?: string;
  grantId?: string;
  createdByUserId?: string;
  participation?: 'initiated' | 'participated';
  createdAt: string;
  updatedAt: string;
}

/** Opaque restriction passed through to the owning collaboration module. */
export type CollaborationGrant = Record<string, unknown>;

export interface StartCollaborationRunRequest {
  /** Explicitly leave the inherited working matter on the next turn. */
  clearMatterContext?: boolean;
  /** Discover authorized, ready tools for this turn, or use only explicit selections. */
  capabilityMode?: 'auto' | 'manual';
  /** Explicit source references; content is resolved and authorized by the server. */
  entryContext?: import('./superEntry').EntryContextRef[];
  entryScene?: import('./superEntry').EntryRoutingDecision['scene'];
  /** Context boundary for a new collaboration; existing runs retain their sealed policy. */
  contextPolicy?: 'smart' | 'isolated' | 'explicit';
  runtimeMode?: import('./runtimeModes').RuntimeModeSelection;
  /** Ordered opaque restrictions sealed by Host and interpreted by the consuming module. */
  grants?: CollaborationGrant[];
  requestKey: string;
  /** Exact text shown as the human's message when `message` contains private execution context. */
  userMessage?: string;
  message: string;
  /** Immutable purpose used only when this request creates a Collaboration. */
  purpose?: CollaborationPurpose;
  /** Optional low-cognition collaboration preference; defaults to adaptive. */
  collaborationMode?: CollaborationMode;

  /** Uploaded owner-scoped files to inject as untrusted reference documents. */
  attachmentIds?: string[];
  /** Optional super-entry compiled plan reference from plan.confirm flow. */
  planRef?: CollaborationRunPlanRef;
  /** Runs this request with the authorized Agent instead of automatic participant selection. */
  agentId?: string;
  /** Explicit employee-composer Agent selections; resolved against the authorized catalog. */
  agentIds?: string[];
  failurePolicy?: 'fail_fast' | 'continue_independent' | 'replan';
  maxAgents?: number;
  maxParallelism?: number;
  maxDepth?: number;
  maxHandoffs?: number;
  maxReplans?: number;
  deadlineSeconds?: number;
  /** Optional token limit metadata for runtime policy evaluation. */
  maxTokens?: number;
  /** Optional cost limit metadata for runtime policy evaluation. */
  maxCostMicros?: number;
  permissionMode?: 'always_ask' | 'on_demand' | 'full_access';
  modelPreference?: string;
  thinkingEffort?: 'low' | 'standard' | 'high';
  speedPreference?: 'fast' | 'balanced' | 'stable';
  /** Canonical values validated against the selected ModelHub parameter profile. */
  modelParameters?: Record<string, ModelParameterValue>;
  modelParameterProfileRevision?: string;
  /** Stable public Plugin identities; executable pins are resolved server-side. */
  plugins?: PluginCombinationView;
  /** Existing Collaboration to append to; omitted to create a new Collaboration. */
  collaborationId?: string;
  /** Optional exact, one-Run Matter boundary selected by the user. */
  matterContext?: MatterRunContextRequest;
}

export interface CollaborationRunPlanRef {
  planId: string;
  planRevision: number;
  digest?: string;
}

export type AgentOperationKind =
  'model_call' | 'plugin_call' | 'workflow_call' | 'artifact_call' | 'skill_call';

export type AgentOperationStatus =
  'pending' | 'running' | 'succeeded' | 'failed' | 'unknown' | 'cancelled';

export interface AgentExecutionView {
  id: string;
  tenantId: string;
  agentId: string;
  runtimeRevisionId: string;
  runtimeAuthority: 'production' | 'debug';
  runtimeRevisionDigest: string;
  agentPlanDigest: string;
  triggerId: string;
  triggerKind:
    'conversation' | 'http' | 'schedule' | 'event' | 'queue' | 'webhook' | 'manual' | 'agentCall';
  runtimeSessionId: string;
  conversationId: string;
  status: AgentExecutionStatus;
  failureCode: string;
  deadline: string | null;
  cancelRequestedAt?: string | null;
  attemptCount: number;
  maxAttempts: number | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  created?: boolean;
}

export type ExecutionPluginAbilityType = 'tool' | 'context' | 'event' | 'surface';
export type ExecutionPluginEffect = 'read' | 'write' | 'delete' | 'execute' | 'external';
export type ExecutionPluginConfigurationStatus =
  'not_required' | 'configured' | 'unconfigured' | 'checking' | 'active' | 'invalid' | 'disabled';
export type ExecutionPluginConfigurationSource = 'none' | 'tenant' | 'user' | 'mixed';

export interface ExecutionPluginAbilityView {
  id: string;
  kind: ExecutionPluginAbilityType;
  effect?: ExecutionPluginEffect;
  pendingTitle?: string;
  succeededTitle?: string;
}

export interface ExecutionPluginCatalogItemView extends Omit<
  AssetDisplayMetadata,
  'name' | 'summary'
> {
  lifecycle?: {
    packageKey: string;
    action: 'install' | 'enable' | 'disable';
    controlVersion: number | null;
  };
  enterpriseProvided?: boolean;
  documentationFiles?: import('@keeco/contracts').PluginDocumentationFile[];
  cordisDocument?: import('../pluginMarket/display').PluginDisplayDocument;
  composition?: {
    entryId: string;
    name: string;
    inject: readonly string[];
    provide: readonly string[];
    configurable: boolean;
    configSchema?: Readonly<Record<string, unknown>>;
    config?: unknown;
  };
  selection?: import('@keeco/contracts').SessionPluginSelection;
  installationControlVersion?: number;
  configurationScope?: 'tenant';
  cordisIdentity?: string;
  id: string;
  /** Exact installed configuration target; absent for deployment-level packages. */
  installationHandle?: string;
  packageKey?: string;
  pluginKey?: string;
  /** Harness contract used for compatibility and replacement decisions. */
  contract: string;
  /** Product-facing catalog category; it is not an execution protocol. */
  category: string;
  name: string;
  summary: string;
  providerName: string;
  icon?: string;
  availability: 'ready' | 'unavailable';
  configurationRequired: boolean;
  configurationStatus: ExecutionPluginConfigurationStatus;
  configurationSource?: ExecutionPluginConfigurationSource;
  configurationRevision?: string;
  /** Server-owned selection gate; false Plugins remain visible but cannot be attached. */
  selectable: boolean;
  statusDetail?: string;
  /** Server-owned policy; true only for Plugins attached during this execution. */
  removable: boolean;
  abilities: ExecutionPluginAbilityView[];
  surfaces: Array<'card' | 'form' | 'table' | 'link' | 'artifact'>;
}

/** Product-safe Plugin view for one exact execution plan revision. */
export interface ExecutionPluginCatalogView {
  revision: number;
  /** Opaque compare-and-swap token; UI code must not parse it. */
  revisionToken: string;
  items: ExecutionPluginCatalogItemView[];
  /** Published Plugins that can be attached without exposing runtime routing. */
  availableItems: ExecutionPluginCatalogItemView[];
}

export interface ReviseExecutionPluginsRequest {
  executionId: string;
  expectedRevision: number;
  /** Opaque compare-and-swap token returned by the current catalog. */
  revisionToken: string;
  attachPluginIds: string[];
  detachPluginIds: string[];
}

export interface CollaborationExecutionPluginCatalogView extends ExecutionPluginCatalogView {
  revisionPolicy?: 'sealed';
  /** True only while the private child execution is at a durable revision boundary. */
  canRevise: boolean;
}

export interface CollaborationPluginGroupView {
  /** Public orchestration step identity. Private AgentExecution IDs are never returned. */
  stepId: string;
  agentName: string;
  catalog: CollaborationExecutionPluginCatalogView;
}

export interface CollaborationRuntimePluginsView {
  /** Current Cordis inventory; not a claim about the historical Run closure. */
  currentPlugins?: ExecutionPluginCatalogItemView[];
  collaborationId: string;
  runId: string;
  /** True before the private orchestration Run has been durably published. */
  preparing: boolean;
  /** Immutable Plugin identities sealed with the public Collaboration Run. */
  selectedPluginIds: string[];
  groups: CollaborationPluginGroupView[];
}

export interface ReviseCollaborationPluginsRequest {
  collaborationId: string;
  runId: string;
  stepId: string;
  expectedRevision: number;
  /** Opaque compare-and-swap token returned by this step's current catalog. */
  revisionToken: string;
  attachPluginIds: string[];
  detachPluginIds: string[];
}

export interface ReviseCollaborationPluginsResult {
  collaborationId: string;
  runId: string;
  group: CollaborationPluginGroupView;
}

export interface TriggerAgentExecutionRequest {
  runtimeSessionId: string;
  triggerId: string;
  kind: 'conversation' | 'http' | 'manual';
  requestKey: string;
  payload: PlatformJsonValue;
  pluginIds?: string[];
}

export interface AgentOperationView {
  id: string;
  sequence: number;
  turn: number;
  kind: AgentOperationKind;
  status: AgentOperationStatus;
  modelDependencyId?: string;
  pluginBindingId?: string;
  operation?: string;
  /** Skill attribution for skill_call operations (the pinned catalog key). */
  skillKey?: string;
  /** Reference asset path for skill_read disclosures. */
  skillPath?: string;
  workflowId?: string;
  artifactDependencyId?: string;
  nodeId?: string;
  serviceName?: string;
  requestDigest: string;
  resultDigest?: string;
  failureCode?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  hasResult: boolean;
  providerRefHash?: string;
  /** Owner-scoped correlation to the sanitized Gateway trace for model calls. */
  gatewayRequestId?: string;
}

/** Safe per-operation output projection; skill disclosures are attribution only. */
export interface AgentOperationOutputView {
  op?: string;
  key?: string;
  manifestDigest?: string;
  bytes?: number;
  error?: string;
  [key: string]: PlatformJsonValue | undefined;
}

export interface AgentExecutionObservationView {
  execution: AgentExecutionView;
  operations: AgentOperationView[];
  /** Safe output projections keyed by operation id; instruction bodies never appear. */
  operationOutputs?: Record<string, AgentOperationOutputView>;
  workflowExecutions?: AgentWorkflowExecutionObservationView[];
}

export interface AgentWorkflowExecutionObservationView {
  linkId: string;
  agentOperationId: string;
  workflowExecutionId: string;
  runtimeRevisionId: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'suspended'
    | 'cancelling'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'dead_letter';
  failureCode: string;
  cancelRequestedAt?: string | null;
  deadline: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentExecutionResultView {
  executionId: string;
  payload: PlatformJsonValue;
  reports?: { artifactId: string; title: string; previewUrl: string; downloadUrl: string }[];
}

export interface WorkflowExecutionResultOutputView {
  nodeId: string;
  nodeKind: 'Output' | 'End';
  payload: PlatformJsonValue;
}

export interface WorkflowExecutionResultView {
  executionId: string;
  outputs: WorkflowExecutionResultOutputView[];
}

export interface WorkflowExecutionObservationSummary {
  nodeCount: number;
  runningCount: number;
  waitingCount: number;
  failedCount: number;
  retryCount: number;
  compensationCount?: number;
  checkpointCount: number;
  effectCount: number;
  selectedPathIds: string[];
  unifiedStatus: string;
  fieldPolicy?: string;
}

export interface WorkflowNodeRunView {
  id: string;
  nodeId: string;
  displayName?: string;
  nodeKind: string;
  pathId: string;
  parentPathId?: string;
  parentIteration?: number;
  iteration?: number;
  status: string;
  attemptNumber: number;
  effectKey?: string;
  failureCode?: string;
  childExecutionId?: string;
  childFailureCode?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  version: number;
}

export type WorkflowControlTokenStatus = 'active' | 'consumed' | 'skipped';

/**
 * Status of a workflow execution as reported by the runtime observation
 * surface; the trailing `| string` keeps unknown future states readable.
 */
export type WorkflowExecutionStatusView =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'suspended'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'dead_letter'
  | string;

export interface WorkflowControlTokenView {
  id: string;
  fromNodeId: string;
  fromPort: string;
  toNodeId: string;
  toPort: string;
  sourcePathId: string;
  sourceIteration: number;
  pathId: string;
  parentPathId?: string;
  parentIteration?: number;
  iteration: number;
  status: WorkflowControlTokenStatus | string;
  version: number;
  fieldPolicy?: string;
}

export interface WorkflowCheckpointObservationView {
  id: string;
  nodeRunId: string;
  nodeId: string;
  pathId: string;
  parentPathId?: string;
  parentIteration?: number;
  iteration?: number;
  sequence: number;
  stateDigest: string;
  version: number;
  createdAt: string;
  hasEncryptedPayload: boolean;
}

export interface WorkflowObservationTimelineEvent {
  kind: string;
  at: string;
  nodeId?: string;
  nodeRunId?: string;
  pathId?: string;
  status?: string;
  detail?: string;
  refId?: string;
}

export interface WorkflowNodeIOPreview {
  nodeRunId: string;
  nodeId: string;
  inputDigest?: string;
  outputDigest?: string;
  redacted: boolean;
  policy: string;
}

export type WorkflowWaitKind = 'timer' | 'event';
export type WorkflowWaitStatus = 'pending' | 'signalled' | 'timed_out' | 'cancelled';

export interface WorkflowWaitSubscriptionView {
  id: string;
  executionId: string;
  nodeRunId: string;
  pathId: string;
  kind: WorkflowWaitKind | string;
  subscriptionKey?: string;
  status: WorkflowWaitStatus | string;
  notBefore: string;
  deadline: string;
  hasSignalDigest?: boolean;
  requiresAnswer?: boolean;
  question?: string;
  options?: string[];
  answer?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  fieldPolicy?: string;
}

export type WorkflowHumanTaskStatus =
  'pending' | 'approved' | 'rejected' | 'timed_out' | 'cancelled';

export interface WorkflowHumanTaskView {
  id: string;
  displayName?: string;
  executionId: string;
  nodeRunId: string;
  pathId: string;
  policyRef: string;
  approverUserIds: string[];
  approvalMode: 'any' | 'all';
  decisionCount: number;
  status: WorkflowHumanTaskStatus | string;
  hasDecision?: boolean;
  decidedBy: string;
  deadline: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  fieldPolicy?: string;
}

export interface WorkflowEffectJournalView {
  id: string;
  nodeRunId: string;
  effectKey?: string;
  class: string;
  status: string;
  requestDigest: string;
  hasResult?: boolean;
  attemptNumber: number;
  failureCode?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  fieldPolicy?: string;
}

export interface UnknownWorkflowEffectResolutionCandidate {
  effectId: string;
  effectKey: string;
  status: 'unknown';
  version: number;
  fenceToken: number;
  requestDigest: string;
  providerRef: string;
  attemptNumber: number;
  failureCode: string;
}

export interface ResolveUnknownWorkflowEffectRequest {
  /** Required for confirmed_applied: exact receipt value matching receiptDigest. */
  result?: PlatformJsonObject;
  effectKey: string;
  resolutionKey: string;
  outcome: 'confirmed_applied' | 'confirmed_not_applied';
  expectedVersion: number;
  expectedFenceToken: number;
  expectedRequestDigest: string;
  expectedProviderRef: string;
  receiptRef: string;
  receiptDigest: string;
  reason: string;
}

export interface WorkflowEffectResolutionView {
  created: boolean;
  effect: {
    effectKey: string;
    status: 'confirmed_applied' | 'confirmed_not_applied';
    version: number;
    fenceToken: number;
    requestDigest: string;
    providerRef: string;
  };
  resolution: {
    resolutionKey: string;
    outcome: 'confirmed_applied' | 'confirmed_not_applied';
    effectVersion: number;
    receiptRef: string;
    receiptDigest: string;
    resolvedByUserId: string;
    reason: string;
    createdAt: string;
  };
}

export interface WorkflowNodeOverlayMetrics {
  nodeRunId: string;
  nodeId: string;
  pathId: string;
  parentPathId?: string;
  iteration?: number;
  parentIteration?: number;
  status: string;
  attemptNumber: number;
  waiting?: boolean;
  humanReview?: boolean;
  retrying?: boolean;
  compensating?: boolean;
  compensated?: boolean;
  latencyMillis?: number;
  tokenStatus: string;
  costStatus: string;
  resourceStatus: string;
  unavailableReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  costMinorUnits?: number;
  cpuUnits?: number;
  memoryMB?: number;
}

export interface WorkflowObservationLinkage {
  kind: string;
  status: 'available' | 'unavailable' | string;
  refId?: string;
  reason?: string;
}

export interface WorkflowExecutionObservationView {
  execution: WorkflowExecutionView;
  nodeRuns: WorkflowNodeRunView[];
  tokens: WorkflowControlTokenView[];
  checkpoints: WorkflowCheckpointObservationView[];
  waits: WorkflowWaitSubscriptionView[];
  humanTasks: WorkflowHumanTaskView[];
  effects: WorkflowEffectJournalView[];
  timeline: WorkflowObservationTimelineEvent[];
  nodeIO: WorkflowNodeIOPreview[];
  overlay?: WorkflowNodeOverlayMetrics[];
  linkages?: WorkflowObservationLinkage[];
  summary: WorkflowExecutionObservationSummary;
}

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
