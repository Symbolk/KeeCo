import type { BudgetRow as QueryResultRow } from '@keeco/usage';
import type { OrganizationDirectoryStore } from './storage/admin-directory-store.js';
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
  store: OrganizationDirectoryStore,
  tenantId: string,
  teamId?: string
) {
  const rows = await store.teamRows(tenantId, teamId);
  return rows.map(organizationTeamView);
}

export async function listOrganizationMembers(
  store: OrganizationDirectoryStore,
  tenantId: string,
  asOf = new Date()
) {
  const quota = await store.quota(tenantId);
  if (!quota) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
  const month = billingPeriod(asOf, quota.billing_cycle_day).key;
  const rows = await store.members(
    tenantId,
    month,
    quota.member_monthly_token_limit,
    quota.member_monthly_cost_limit
  );
  return {
    overview: [],
    teams: await listOrganizationTeams(store, tenantId),
    risks: [],
    generatedAt: new Date().toISOString(),
    members: rows.map((r) => ({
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

export const organizationTeamView = (r: QueryResultRow) => ({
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
});
