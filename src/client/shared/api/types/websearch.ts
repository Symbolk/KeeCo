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
