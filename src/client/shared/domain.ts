export type UserStatus = 'active' | 'suspended' | 'archived';
export type TenantStatus = 'active' | 'paused' | 'archived';
export type RoleCode =
  | 'system_admin'
  | 'platform_operator'
  | 'license_admin'
  | 'platform_auditor'
  | 'tenant_admin'
  | 'api_admin'
  | 'model_admin'
  | 'usage_admin'
  | 'team_owner'
  | 'member';
export interface AdminMetric {
  title: string;
  value: number;
  suffix?: string;
  trend: string;
  tone: 'blue' | 'green' | 'amber' | 'red';
}

export interface Tenant {
  id: string;
  name: string;
  code: string;
  ownerName: string;
  status: TenantStatus;
  description: string;
  licensePlan: string;
  licensedSeats: number;
  licenseExpiresAt: string;
  userCount: number;
  enabledModelCount: number;
  monthlyTokens: number;
  monthlyCostCents: number;
  quotaPercent: number;
  llmProfile: string;
  updatedAt: string;
}

export interface ModelGrant {
  id: string;
  modelId: string;
  provider: string;
  grantScope: 'tenant' | 'team' | 'user';
  assignee: string;
  status: 'enabled' | 'disabled';
}

export interface TenantModelConfig {
  id: string;
  tenantId: string;
  modelId: string;
  provider: string;
  contextWindow: string;
  price: string;
  status: 'enabled' | 'disabled';
  availableToUsers: boolean;
  defaultForNewUsers: boolean;
  enabledUserCount: number;
  latencyMs: number;
}

export interface LlmProviderConfig {
  id: string;
  tenantId: string;
  provider: string;
  baseUrl: string;
  authMode: 'api_key' | 'managed_secret' | 'internal';
  status: 'connected' | 'warning' | 'disabled';
  rpmLimit: number;
  tpmLimit: number;
  updatedAt: string;
}

export interface UsagePoint {
  label: string;
  tokens: number;
  costCents: number;
}

export interface RuntimeEvent {
  id: string;
  instanceId: string;
  title: string;
  detail: string;
  status: 'success' | 'processing' | 'warning' | 'error';
  time: string;
}

export interface ModelCatalogItem {
  id: string;
  provider: string;
  contextWindow: string;
  price: string;
  status: 'enabled' | 'disabled';
  grantedUsers: number;
  latencyMs: number;
}

export interface QueueItem {
  id: string;
  ownerName: string;
  reason: string;
  priority: string;
  waitingMinutes: number;
}
