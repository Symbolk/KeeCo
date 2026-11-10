import type { PoolClient, QueryResultRow } from 'pg';
import { MonthlyBudgetError } from './budget-error.js';
import { decimalToPicos } from './money.js';

/** A source references its existing authoritative owner; it is not a wallet ID. */
export interface FundingSource {
  kind: 'enterprise' | 'account';
  ownerId: string;
}
export interface ChargeAttribution {
  accountId: string;
  fundingSource: FundingSource;
}

/** The legacy member is only a proof of current eligibility, never the billed person. */
export async function resolveBudgetAccount(
  client: PoolClient,
  tenantId: string,
  userId: string,
  expectedAccountId?: string
): Promise<ChargeAttribution> {
  const row = (
    await client.query(
      `SELECT m.account_id,s.account_id AS historical_account,t.kind
     FROM identity_account_memberships m
     JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
     JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
     JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active'
     LEFT JOIN billing_account_subjects s ON s.user_id=m.user_id AND s.tenant_id=m.tenant_id
     WHERE m.user_id=$2 AND m.tenant_id=$1 AND m.status='linked'
     FOR SHARE OF m,a,u,t`,
      [tenantId, userId]
    )
  ).rows[0];
  if (!row) throw new MonthlyBudgetError('billing_subject_unavailable', 403);
  if (
    row.historical_account !== row.account_id ||
    (expectedAccountId && expectedAccountId !== row.account_id)
  )
    throw new MonthlyBudgetError('billing_account_attribution_conflict', 409);
  return {
    accountId: row.account_id,
    fundingSource:
      row.kind === 'personal'
        ? { kind: 'account', ownerId: row.account_id }
        : { kind: 'enterprise', ownerId: tenantId }
  };
}

/** Preserve legacy policy rows. Conflicting grants require an explicit account policy. */
export async function accountBudgetPolicy(client: PoolClient, tenantId: string, accountId: string) {
  const own = (
    await client.query(
      "SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type='account' AND subject_id=$2",
      [tenantId, accountId]
    )
  ).rows[0];
  if (own) return own;
  const rows = (
    await client.query(
      `SELECT p.* FROM monthly_quota_policies p JOIN billing_account_subjects s
     ON s.tenant_id=p.tenant_id AND s.user_id=p.subject_id
     WHERE p.tenant_id=$1 AND p.subject_type='user' AND s.account_id=$2 ORDER BY p.id`,
      [tenantId, accountId]
    )
  ).rows;
  const fields = [
    'token_limit',
    'cost_limit',
    'temporary_allowance_tokens',
    'temporary_allowance_cost',
    'overage_policy',
    'status',
    'warning_thresholds'
  ];
  if (
    rows.some((row) =>
      fields.some((field) => JSON.stringify(row[field]) !== JSON.stringify(rows[0][field]))
    )
  )
    throw new MonthlyBudgetError('billing_legacy_policy_conflict', 409);
  return rows[0];
}

/** Historical rows remain authoritative for old consumption and late receipts.
 * New account rows contain only new consumption. Summing these disjoint rows
 * avoids copying balances and keeps outstanding old reservations effective. */
export async function accountBudgetRows(
  client: PoolClient,
  tenantId: string,
  accountId: string,
  month: string
) {
  return (
    await client.query(
      `SELECT q.* FROM monthly_quotas q WHERE q.tenant_id=$1 AND q.month=$3 AND
     ((q.subject_type='account' AND q.subject_id=$2) OR
      (q.subject_type='user' AND EXISTS (SELECT 1 FROM billing_account_subjects s
        WHERE s.tenant_id=q.tenant_id AND s.user_id=q.subject_id AND s.account_id=$2)))
     ORDER BY q.subject_type,q.id`,
      [tenantId, accountId, month]
    )
  ).rows;
}

export function accountBudgetTotals(rows: QueryResultRow[]) {
  return rows.reduce(
    (sum, row) => ({
      usedTokens: sum.usedTokens + BigInt(row.used_tokens),
      usedCost: sum.usedCost + decimalToPicos(row.used_cost),
      reservedTokens: sum.reservedTokens + BigInt(row.reserved_tokens),
      reservedCost: sum.reservedCost + decimalToPicos(row.reserved_cost)
    }),
    { usedTokens: 0n, usedCost: 0n, reservedTokens: 0n, reservedCost: 0n }
  );
}

/** Preserve a historical period's effective limit, never add member limits. */
export function accountBudgetLimit(
  rows: QueryResultRow[],
  fallback: { tokens: bigint; cost: bigint }
) {
  const own = rows.find((row) => row.subject_type === 'account');
  if (own) return { tokens: BigInt(own.token_limit), cost: decimalToPicos(own.cost_limit) };
  if (!rows.length) return fallback;
  if (
    rows.some(
      (row) => row.token_limit !== rows[0]!.token_limit || row.cost_limit !== rows[0]!.cost_limit
    )
  )
    throw new MonthlyBudgetError('billing_legacy_limit_conflict', 409);
  return { tokens: BigInt(rows[0]!.token_limit), cost: decimalToPicos(rows[0]!.cost_limit) };
}
