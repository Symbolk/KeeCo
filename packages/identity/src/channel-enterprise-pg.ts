import type { Pool, QueryResultRow } from 'pg';
import type {
  ChannelEnterpriseTenantReader,
  EnterpriseChannelProvider
} from './channel-binding.js';

/**
 * PostgreSQL-backed enterprise tenant reader (P19 batch 44) — the
 * EnabledEnterpriseTenantReader half of the enterprise org-auth channel
 * plane, over the existing enterprise_auth_settings table (0059; no new
 * migration).
 *
 * Fidelity notes against the legacy postgres EnterpriseAuthRepository
 * (enterprise_auth.go enabledTenantByCorpSQL):
 *  - the join target is identity_tenants (the 0040+ authority) filtered to
 *    status='active'; the legacy `NOT t.deleted` arm has no local
 *    counterpart because identity_tenants carries no deleted flag (0032);
 *  - the legacy `OR ($1='dingtalk' AND t.dingtalk_corp_id=$2)` fallback is
 *    not ported: the legacy tenants table carried dingtalk_corp_id directly,
 *    and the local schema deliberately does not — the dingtalk corp binding
 *    lives in enterprise_auth_settings like every other provider, so one
 *    code path covers all three enterprise providers;
 *  - the legacy `ORDER BY EXISTS(...) DESC` preferred the settings-row match
 *    over the column fallback; with only the settings-row arm remaining the
 *    ordering is moot (EXISTS is the sole predicate);
 *  - the legacy row scan returned a full domain.Tenant; the channel plane
 *    contract (ChannelEnterpriseTenantReader) only consumes id + status.
 */

const ENABLED_TENANT_BY_CORP_SQL = `
SELECT t.id, t.status
FROM identity_tenants t
WHERE t.status = 'active'
  AND EXISTS (
    SELECT 1
    FROM enterprise_auth_settings p
    WHERE p.tenant_id = t.id
      AND p.provider = $1
      AND p.corp_id = $2
      AND p.enabled = true
  )
LIMIT 1`;

export class PgChannelEnterpriseTenantReader implements ChannelEnterpriseTenantReader {
  constructor(private readonly pool: Pool) {}

  async tenantByEnabledProviderCorpId(
    provider: EnterpriseChannelProvider,
    corpId: string
  ): Promise<{ readonly id: string; readonly status: string } | null> {
    const result = await this.pool.query<QueryResultRow>(ENABLED_TENANT_BY_CORP_SQL, [
      provider,
      corpId
    ]);
    const row = result.rows[0];
    return row ? { id: String(row['id']), status: String(row['status']) } : null;
  }
}
