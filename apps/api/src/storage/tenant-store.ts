/** Persistence port consumed by the single tenant administration API.
 * Rows retain the existing wire projection; no SQL executor crosses this boundary. */
export type TenantRow = Record<string, unknown>;
export interface TenantListFilter {
  id?: string;
  search?: string;
  status?: string;
  sort?: string;
  order?: string;
}
export interface TenantStore {
  profile(id: string): Promise<{ id: string; name: string } | null>;
  updateProfile(
    actor: { tenantId: string; userId: string },
    name: string
  ): Promise<{ id: string; name: string } | null>;
  count(filter: TenantListFilter): Promise<number>;
  list(
    filter: TenantListFilter,
    pagination?: { limit: number; offset: number }
  ): Promise<TenantRow[]>;
  summaries(ids: string[], includeAudit: boolean): Promise<Map<string, Record<string, unknown>>>;
  get(id: string): Promise<TenantRow | null>;
  create(id: string, name: string, actorUserId: string): Promise<TenantRow>;
  update(id: string, changes: Record<string, unknown>, actorUserId: string): Promise<TenantRow>;
  suspend(id: string, reason: string, actorUserId: string): Promise<boolean>;
  quota(id: string): Promise<TenantRow | null>;
  updateQuota(
    actor: { tenantId: string; userId: string },
    body: Record<string, unknown>,
    audit: { reason: string; acknowledged: true }
  ): Promise<TenantRow>;
}
export const tenantMutableFields = new Set([
  'name',
  'tenant_identifier',
  'enterprise_domain',
  'manager_emails',
  'plan',
  'region',
  'default_language',
  'data_retention_days',
  'model_group',
  'agent_visibility',
  'connector_scope',
  'sso_required',
  'api_key_policy',
  'audit_retention_days',
  'sensitive_config_lock',
  'workspace_limit'
]);
