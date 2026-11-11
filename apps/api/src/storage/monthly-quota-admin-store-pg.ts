import { PgCostGovernanceStore } from './cost-governance-store-pg.js';
import type { Pool, PoolClient } from 'pg';
import { PgBudgetStorage, PgMonthlyReconciliation } from '@keeco/usage';
import { PgTenantQuotaEditor } from './tenant-quota-store-pg.js';
import { tenantCostGovernance } from '../cost-governance.js';
import type { MonthlyQuotaAdminStore, MonthlyQuotaOperation } from './monthly-quota-admin-store.js';
const statements: Record<MonthlyQuotaOperation, string> = {
  audit: `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
    VALUES ($1,$2,$3,$4,'monthly_quota',$5,$6,now())`,
  memberSubject: `SELECT m.user_id FROM identity_account_memberships m JOIN identity_users u
       ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
       WHERE m.tenant_id=$1 AND m.status='linked' AND
       (($2='user' AND m.user_id=$3) OR ($2='account' AND m.account_id=$3))`,
  tenantQuota: 'SELECT * FROM tenant_quotas WHERE tenant_id=$1',
  reconciliationError:
    'SELECT reconciliation_error FROM monthly_quota_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
  retryReconciliation: `UPDATE monthly_quota_reservations SET reconciliation_state='pending',reconciliation_attempts=0,
         reconciliation_next_at=now(),reconciliation_error=NULL,reconciliation_lease=NULL,reconciliation_lease_until=NULL
         WHERE tenant_id=$1 AND id=$2 AND reconciliation_state='manual' AND state IN ('reserved','uncertain')
         AND (reconciliation_lease_until IS NULL OR reconciliation_lease_until<now()) RETURNING id`,
  policy:
    'SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3',
  upsertPolicy: `INSERT INTO monthly_quota_policies(id,tenant_id,subject_type,subject_id,token_limit,cost_limit,warning_thresholds,overage_policy,
      temporary_allowance_tokens,temporary_allowance_cost,status,updated_by,created_at,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id) DO UPDATE SET
      token_limit=EXCLUDED.token_limit,cost_limit=EXCLUDED.cost_limit,warning_thresholds=EXCLUDED.warning_thresholds,overage_policy=EXCLUDED.overage_policy,
      temporary_allowance_tokens=EXCLUDED.temporary_allowance_tokens,temporary_allowance_cost=EXCLUDED.temporary_allowance_cost,status=EXCLUDED.status,
      updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING *`,
  savePeriodLimits: `INSERT INTO monthly_quotas(id,tenant_id,subject_type,subject_id,month,token_limit,cost_limit,used_tokens,used_cost,created_at,updated_at)
          VALUES ($7,$1,$2,$3,$4,$5,$6,0,0,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id,month)
          DO UPDATE SET token_limit=EXCLUDED.token_limit,cost_limit=EXCLUDED.cost_limit,updated_at=now()`,
  period:
    'SELECT * FROM monthly_quotas WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3 AND month=$4 FOR UPDATE',
  resetPeriod: 'UPDATE monthly_quotas SET used_tokens=0,used_cost=0,updated_at=now() WHERE id=$1',
  riskRows: `SELECT q.*,COALESCE(p.overage_policy,'block') overage_policy,COALESCE(p.warning_thresholds,ARRAY[80,90,100]) warning_thresholds,
      COALESCE(ac.display_name,u.display_name,t.name,it.name,q.subject_id) subject_label FROM monthly_quotas_effective q
      LEFT JOIN LATERAL (SELECT p.* FROM monthly_quota_policies p WHERE p.tenant_id=q.tenant_id AND
        ((p.subject_type=q.subject_type AND p.subject_id=q.subject_id) OR (q.subject_type='account' AND p.subject_type='user'
          AND EXISTS (SELECT 1 FROM billing_account_subjects bs WHERE bs.tenant_id=p.tenant_id AND bs.user_id=p.subject_id AND bs.account_id=q.subject_id)))
        ORDER BY (p.subject_type=q.subject_type) DESC,p.id LIMIT 1) p ON p.status='active'
      LEFT JOIN identity_account_credentials ac ON q.subject_type='account' AND ac.account_id=q.subject_id
      LEFT JOIN identity_users u ON q.subject_type='user' AND u.id=q.subject_id LEFT JOIN teams t ON q.subject_type='team' AND t.id=q.subject_id
      LEFT JOIN identity_tenants it ON q.subject_type='tenant' AND it.id=q.subject_id WHERE q.tenant_id=$1 AND q.month=$2`,
  ratesPage: `WITH meta AS (
           SELECT count(*)::bigint AS total FROM billing_currency_rates
         ), bounds AS (
           SELECT total, least($2::bigint, greatest(1,(total+$1::bigint-1)/$1)) AS current FROM meta
         )
         SELECT bounds.total,bounds.current,r.base_currency,r.quote_currency,
                to_char(r.rate_date,'YYYY-MM-DD') AS rate_date,r.rate,r.source
         FROM bounds LEFT JOIN LATERAL (
           SELECT base_currency,quote_currency,rate_date,rate,source FROM billing_currency_rates
           ORDER BY rate_date DESC,base_currency,quote_currency LIMIT $1 OFFSET ((bounds.current-1)*$1)
         ) r ON true ORDER BY r.rate_date DESC,r.base_currency,r.quote_currency`
};
export class PgMonthlyQuotaAdmin implements MonthlyQuotaAdminStore<PoolClient> {
  readonly budget: PgBudgetStorage;
  readonly editor: PgTenantQuotaEditor;
  readonly reconciliation: PgMonthlyReconciliation;
  constructor(private readonly pool: Pool) {
    this.budget = new PgBudgetStorage(pool);
    this.editor = new PgTenantQuotaEditor(pool);
    this.reconciliation = new PgMonthlyReconciliation(pool);
  }
  transaction<T>(tenantId: string, work: (tx: PoolClient) => Promise<T>) {
    return this.budget.transaction(tenantId, work);
  }
  async subjectExists(tx: PoolClient, tenantId: string, type: 'tenant' | 'team', id: string) {
    return !!(
      await tx.query(
        type === 'tenant'
          ? 'SELECT id FROM identity_tenants WHERE id=$1 AND id=$2'
          : "SELECT id FROM teams WHERE id=$1 AND tenant_id=$2 AND NOT deleted AND status='active'",
        [id, tenantId]
      )
    ).rowCount;
  }
  execute(tx: PoolClient | null, operation: MonthlyQuotaOperation, values: unknown[]) {
    return (tx ?? this.pool).query(statements[operation], values);
  }
  costGovernance(tenantId: string, query: Record<string, unknown>) {
    return tenantCostGovernance(new PgCostGovernanceStore(this.pool), tenantId, query);
  }
}
