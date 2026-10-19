export interface EnterprisePolicyView {
  id: string;
  tenantId: string;
  status: 'draft' | 'verified' | 'enabled' | 'disabled';
  modelIds: string[];
  clients: ('web' | 'desktop')[];
  memberIds: string[];
  allMembers: boolean;
  lifetimeHours: number;
  revision: number;
}
export interface EnterpriseAccessSettingsView {
  policy: EnterprisePolicyView | null;
  models: { id: string; name: string; ready: boolean }[];
  members: { id: string; name: string }[];
}
export interface EnterpriseConsentView {
  accountId: string;
  displayName: string;
  target: { kind: 'web' | 'desktop'; id: string };
  enterprises: {
    id: string;
    name: string;
    policy: EnterprisePolicyView | null;
    eligible: boolean;
    models: { id: string; name: string; ready: boolean }[];
  }[];
  grants: { id: string; tenantId: string; modelId: string; expiresAt: string; inactive: boolean }[];
  devices: { id: string; name: string }[];
}
