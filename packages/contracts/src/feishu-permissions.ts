import type { OperationManifest } from './connector-registry.js';

export interface FeishuPermissionFeature extends Pick<
  OperationManifest,
  'requiredScopes' | 'requiredScopeAlternatives'
> {
  id: string;
  title: string;
  userAuthorization: boolean;
  appAuthorization: boolean;
}

export interface FeishuPermissionIdentity {
  id: string;
  label: string;
  kind: 'user' | 'app';
  clientId: string;
  tenantKey: string | null;
}

export interface FeishuConsentBinding {
  connectionId: string;
  appId: string;
  authMethod: 'oauth-pkce' | 'device-code' | 'client-credentials';
  grantedScopes: readonly string[];
}

export interface FeishuPermissionReport {
  providerAppId?: string;
  userBinding?: FeishuConsentBinding;
  appBinding?: FeishuConsentBinding;
  legacyConnectionId?: string;
  identities: FeishuPermissionIdentity[];
  selectedId: string | null;
  features: FeishuPermissionFeature[];
  account: { label: string; status: 'active' | 'expired'; scopes: readonly string[] } | null;
  platform:
    | { status: 'unconnected' | 'unavailable' | 'select' }
    | {
        status: 'verified';
        clientId: string;
        checkedAt: string;
        scopes: { scopeName: string; scopeType?: 'user' | 'tenant'; grantStatus: 1 | 2 }[];
      };
}
