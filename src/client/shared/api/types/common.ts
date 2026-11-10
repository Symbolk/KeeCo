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

export type GlobalTagQuery = TableQueryParams & {
  id?: string;
  includePermissions?: boolean;
  type?: GlobalTagType;
  status?: GlobalTagStatus;
};

export interface GlobalTagsResponse extends ListResponse<GlobalTagView> {
  usageUnavailable?: string[];
  canManage?: boolean;
}

export interface GlobalTagView {
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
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
  i18n?: import('@keeco/contracts').AssetI18n | undefined;
  label: string;
  iconKey?: string;
  avatarUrl?: string;
  badge?: string;
  colorTheme?: string;
  colorHex?: string;
  type?: GlobalTagType;
  description?: string;
  status?: GlobalTagStatus;
  sortOrder?: number;
}

export type UpdateGlobalTagRequest = Partial<CreateGlobalTagRequest>;
