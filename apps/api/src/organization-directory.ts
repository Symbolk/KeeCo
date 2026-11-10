import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { billingPeriod, decimalToPicos, MonthlyBudgetError } from '@keeco/usage';

const number = (value: unknown): number => {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result)) throw new MonthlyBudgetError('billing_display_overflow', 503);
  return result;
};
const cents = (value: unknown) =>
  number((decimalToPicos(String(value ?? 0)) + 5_000_000_000n) / 10_000_000_000n);

/** Directory projections never create identities, memberships or billing rows. */
export async function listOrganizationTeams(
  pool: Pool | PoolClient,
  tenantId: string,
  teamId?: string
) {
  const rows = await pool.query<QueryResultRow>(
    `SELECT t.*, count(u.id)::int AS member_count,
      count(u.id) FILTER (WHERE u.status='active')::int AS active_count
     FROM teams t LEFT JOIN team_members m ON m.team_id=t.id
     LEFT JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=t.tenant_id AND u.status<>'deleted'
     WHERE t.tenant_id=$1 AND NOT t.deleted AND ($2::text IS NULL OR t.id=$2) GROUP BY t.id ORDER BY t.created_at,t.id`,
    [tenantId, teamId ?? null]
  );
  return rows.rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    parentTeamId: r.parent_team_id,
    memberCount: r.member_count,
    activeCount: r.active_count,
    monthlyTokenLimit: number(r.monthly_token_limit),
    monthlyCostLimitCents: cents(r.monthly_cost_limit),
    memberMonthlyTokenLimit: number(r.member_monthly_token_limit),
    memberMonthlyCostLimitCents: cents(r.member_monthly_cost_limit),
    createdAt: new Date(r.created_at).toISOString()
  }));
}

export async function listOrganizationMembers(pool: Pool, tenantId: string, asOf = new Date()) {
  const quota = (await pool.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [tenantId]))
    .rows[0];
  if (!quota) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
  const month = billingPeriod(asOf, quota.billing_cycle_day).key;
  const rows = await pool.query<QueryResultRow>(
    `SELECT u.id,u.tenant_id,ba.account_id,u.email,u.display_name,u.status,u.roles,u.created_at,u.updated_at,
      COALESCE(m.team_ids,ARRAY[]::text[]) AS team_ids,COALESCE(m.team_names,ARRAY[]::text[]) AS team_names,
      m.primary_team_id,m.primary_team_name,
      COALESCE(q.token_limit,CASE WHEN p.status='active' AND p.token_limit>0 THEN p.token_limit+p.temporary_allowance_tokens END,inherited.tokens,$3::bigint) AS quota_tokens,
      COALESCE(q.cost_limit,CASE WHEN p.status='active' AND p.cost_limit>0 THEN p.cost_limit+p.temporary_allowance_cost END,inherited.cost,$4::numeric) AS quota_cost,
      CASE WHEN q.token_limit IS DISTINCT FROM COALESCE(CASE WHEN p.status='active' AND p.token_limit>0 THEN p.token_limit+p.temporary_allowance_tokens END,inherited.tokens,$3::bigint)
          AND q.subject_id IS NOT NULL THEN 'period' WHEN p.status='active' AND p.token_limit>0 THEN 'custom' WHEN inherited.tokens IS NOT NULL THEN 'team' ELSE 'tenant' END AS token_source,
      CASE WHEN q.cost_limit IS DISTINCT FROM COALESCE(CASE WHEN p.status='active' AND p.cost_limit>0 THEN p.cost_limit+p.temporary_allowance_cost END,inherited.cost,$4::numeric)
          AND q.subject_id IS NOT NULL THEN 'period' WHEN p.status='active' AND p.cost_limit>0 THEN 'custom' WHEN inherited.cost IS NOT NULL THEN 'team' ELSE 'tenant' END AS cost_source,
      COALESCE(q.used_tokens,0) AS used_tokens,COALESCE(q.used_cost,0) AS used_cost,
      CASE WHEN p.status='active' THEN p.warning_thresholds END AS warning_thresholds,CASE WHEN p.status='active' THEN p.overage_policy END AS overage_policy,COALESCE(p.policy_conflict,false) AS quota_conflict,
      (SELECT count(*)::int FROM gateway_api_keys k WHERE k.tenant_id=u.tenant_id AND k.user_id=u.id
        AND NOT k.deleted AND k.status='active' AND k.revoked_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at>now())) AS api_key_count
     FROM identity_users u
     LEFT JOIN billing_account_subjects ba ON ba.user_id=u.id AND ba.tenant_id=u.tenant_id
     LEFT JOIN LATERAL (
       SELECT array_agg(t.id ORDER BY t.id) AS team_ids,array_agg(t.name ORDER BY t.id) AS team_names,
         (array_agg(t.id ORDER BY t.id) FILTER (WHERE tm.is_primary))[1] AS primary_team_id,
         (array_agg(t.name ORDER BY t.id) FILTER (WHERE tm.is_primary))[1] AS primary_team_name
       FROM team_members tm JOIN teams t ON t.id=tm.team_id AND t.tenant_id=u.tenant_id AND NOT t.deleted
       WHERE tm.user_id=u.id
     ) m ON true
     LEFT JOIN LATERAL (
       WITH RECURSIVE chain AS (
         SELECT t.*,0 AS depth,ARRAY[t.id] AS path FROM team_members tm JOIN teams t ON t.id=tm.team_id
         WHERE tm.user_id=u.id AND tm.is_primary AND t.tenant_id=u.tenant_id AND NOT t.deleted AND t.status='active'
         UNION ALL SELECT t.*,c.depth+1,c.path||t.id FROM chain c JOIN teams t ON t.id=c.parent_team_id
         WHERE t.tenant_id=u.tenant_id AND NOT t.deleted AND t.status='active' AND NOT t.id=ANY(c.path) AND c.depth<64
       ) SELECT
         (SELECT member_monthly_token_limit FROM chain WHERE member_monthly_token_limit>0 ORDER BY depth,id LIMIT 1) AS tokens,
         (SELECT member_monthly_cost_limit FROM chain WHERE member_monthly_cost_limit>0 ORDER BY depth,id LIMIT 1) AS cost
     ) inherited ON true
     LEFT JOIN monthly_quotas_effective q ON q.tenant_id=u.tenant_id AND q.subject_type=CASE WHEN ba.account_id IS NULL THEN 'user' ELSE 'account' END AND q.subject_id=COALESCE(ba.account_id,u.id) AND q.month=$2
     LEFT JOIN LATERAL (SELECT p.*,
       (p.subject_type='user' AND EXISTS (
         SELECT 1 FROM monthly_quota_policies other JOIN billing_account_subjects os
         ON os.tenant_id=other.tenant_id AND os.user_id=other.subject_id
         WHERE other.tenant_id=u.tenant_id AND other.subject_type='user' AND os.account_id=ba.account_id
         AND (other.token_limit,other.cost_limit,other.temporary_allowance_tokens,other.temporary_allowance_cost,
              other.overage_policy,other.status,other.warning_thresholds)
           IS DISTINCT FROM (p.token_limit,p.cost_limit,p.temporary_allowance_tokens,p.temporary_allowance_cost,
              p.overage_policy,p.status,p.warning_thresholds))) AS policy_conflict
       FROM monthly_quota_policies p WHERE p.tenant_id=u.tenant_id
       AND ((p.subject_type='account' AND p.subject_id=ba.account_id) OR (p.subject_type='user' AND
         (p.subject_id=u.id OR EXISTS (SELECT 1 FROM billing_account_subjects old
          WHERE old.tenant_id=p.tenant_id AND old.user_id=p.subject_id AND old.account_id=ba.account_id))))
       ORDER BY (p.subject_type='account') DESC,p.id LIMIT 1) p ON true
     WHERE u.tenant_id=$1 AND u.status<>'deleted' ORDER BY u.created_at,u.id`,
    [tenantId, month, quota.member_monthly_token_limit, quota.member_monthly_cost_limit]
  );
  return {
    overview: [],
    teams: await listOrganizationTeams(pool, tenantId),
    risks: [],
    generatedAt: new Date().toISOString(),
    members: rows.rows.map((r) => ({
      id: r.id,
      accountId: r.account_id ?? null,
      tenantId: r.tenant_id,
      email: r.email,
      displayName: r.display_name,
      status: r.status,
      roles: r.roles,
      externalRoles: [],
      teamIds: r.team_ids,
      teamNames: r.team_names,
      primaryTeamId: r.primary_team_id ?? undefined,
      primaryTeamName: r.primary_team_name ?? undefined,
      monthlyTokens: number(r.used_tokens),
      monthlyCostCents: cents(r.used_cost),
      quotaTokenLimit: number(r.quota_tokens),
      quotaCostLimitYuan: Number(r.quota_cost),
      quotaWarningThresholds: r.warning_thresholds ?? [],
      quotaOveragePolicy: r.overage_policy ?? 'block',
      quotaSource: r.token_source === r.cost_source ? r.token_source : 'mixed',
      quotaStatus: r.quota_conflict ? 'unavailable' : 'active',
      apiKeyCount: r.api_key_count,
      risks: [],
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString()
    }))
  };
}
