import type { Pool, PoolClient } from 'pg';
import { resolveBudgetAccount, accountBudgetPolicy, accountBudgetRows } from './account-budget.js';
import type { BudgetOperation, BudgetStorage } from './monthly-budget-storage.js';
const statements: Record<BudgetOperation, string> = {
  hasTenantPolicy: 'SELECT 1 FROM tenant_quotas WHERE tenant_id=$1',
  isMigratedTenant: 'SELECT 1 FROM identity_tenant_migration_map WHERE identity_tenant_id=$1',
  receiptPricing:
    'SELECT pricing_snapshot,model_catalog_id FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2',
  tenantPolicy: 'SELECT * FROM tenant_quotas WHERE tenant_id=$1',
  teamAncestors:
    "WITH RECURSIVE chain AS (\n      SELECT t.*,0 AS depth,ARRAY[t.id] AS path FROM team_members m JOIN teams t ON t.id=m.team_id\n        WHERE m.user_id=$1 AND m.is_primary AND t.tenant_id=$2 AND NOT t.deleted AND t.status='active'\n      UNION ALL SELECT p.*,c.depth+1,c.path||p.id FROM teams p JOIN chain c ON p.id=c.parent_team_id\n        WHERE p.tenant_id=$2 AND NOT p.deleted AND p.status='active' AND NOT p.id=ANY(c.path) AND c.depth<64\n      ) SELECT * FROM chain ORDER BY depth,id",
  lockTenant: "SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))",
  savePeriodLimits:
    'INSERT INTO monthly_quotas(id,tenant_id,subject_type,subject_id,month,token_limit,cost_limit,used_tokens,used_cost,created_at,updated_at)\n        VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id,month)\n        DO UPDATE SET token_limit=EXCLUDED.token_limit,cost_limit=EXCLUDED.cost_limit,updated_at=now()',
  activeMembers:
    "SELECT u.id FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked' WHERE u.tenant_id=$1 AND u.status='active' AND ($2::text[] IS NULL OR u.id=ANY($2))",
  hasReservation: 'SELECT 1 FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2',
  exchangeRate:
    "SELECT rate FROM billing_currency_rates WHERE base_currency=$1 AND quote_currency='CNY'\n          AND rate_date<=($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date ORDER BY rate_date DESC LIMIT 1",
  insertReservation:
    "INSERT INTO monthly_quota_reservations(id,tenant_id,user_id,request_id,state,currency,exchange_rate,estimated_tokens,estimated_cost,pricing_snapshot,model_catalog_id,account_id,funding_kind,funding_owner_id)\n        VALUES ($1,$2,$3,$4,'reserved',$5,$6,$7,$8,$9,$10,$11,$12,$13)",
  subjectPolicy:
    'SELECT * FROM monthly_quota_policies WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3',
  ensurePeriod:
    'INSERT INTO monthly_quotas(id,tenant_id,subject_type,subject_id,month,token_limit,cost_limit,used_tokens,used_cost,created_at,updated_at)\n          VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,now(),now()) ON CONFLICT (tenant_id,subject_type,subject_id,month) DO NOTHING',
  periodForSubject:
    'SELECT * FROM monthly_quotas WHERE tenant_id=$1 AND subject_type=$2 AND subject_id=$3 AND month=$4 FOR UPDATE',
  reservePeriod:
    'UPDATE monthly_quotas SET reserved_tokens=reserved_tokens+$2,reserved_cost=reserved_cost+$3,updated_at=now() WHERE id=$1',
  linkReservation: 'INSERT INTO monthly_quota_reservation_subjects VALUES ($1,$2)',
  prepareReconciliation:
    "UPDATE monthly_quota_reservations SET dispatch_state='prepared',reconciliation_context=$2 WHERE id=$1",
  reservationForRequest:
    'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
  reservationPeriods:
    'SELECT q.* FROM monthly_quotas q JOIN monthly_quota_reservation_subjects s ON s.quota_id=q.id WHERE s.reservation_id=$1 ORDER BY q.id FOR UPDATE OF q',
  extendReservation:
    "UPDATE monthly_quota_reservations SET estimated_tokens=$2,estimated_cost=$3,updated_at=now(),reconciliation_next_at=now()+interval '15 minutes' WHERE id=$1",
  receiptForRequest: 'SELECT * FROM usage_events WHERE tenant_id=$1 AND request_id=$2',
  dispatchState:
    'SELECT dispatch_state,state FROM monthly_quota_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
  markReleased: "UPDATE monthly_quota_reservations SET state='released' WHERE id=$1",
  reservationById:
    'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
  markUncertain:
    "UPDATE monthly_quota_reservations SET state='uncertain',updated_at=now() WHERE id=$1",
  receiptExempt:
    'SELECT coalesce(legacy_quota_exempt,false) AS exempt FROM usage_events\n         WHERE tenant_id=$1 AND request_id=$2',
  settlePeriods:
    'UPDATE monthly_quotas q SET reserved_tokens=q.reserved_tokens-$2,reserved_cost=q.reserved_cost-$3,\n        used_tokens=q.used_tokens+$4,used_cost=q.used_cost+$5,updated_at=now()\n        FROM monthly_quota_reservation_subjects s WHERE s.reservation_id=$1 AND q.id=s.quota_id',
  finishSettlement:
    "UPDATE monthly_quota_reservations SET state='settled',actual_tokens=$2,actual_cost=$3,updated_at=now(),reconciliation_state='done',reconciled_at=now(),reconciliation_error=NULL WHERE id=$1",
  reservationIdentity:
    'SELECT id,user_id,currency FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
  releasePeriods:
    'UPDATE monthly_quotas q SET reserved_tokens=q.reserved_tokens-$2,reserved_cost=q.reserved_cost-$3,updated_at=now()\n        FROM monthly_quota_reservation_subjects s WHERE s.reservation_id=$1 AND q.id=s.quota_id',
  finishRelease:
    "UPDATE monthly_quota_reservations SET state='released',updated_at=now(),reconciliation_state='done',reconciled_at=now(),reconciliation_error=NULL WHERE id=$1"
};
export class PgBudgetStorage implements BudgetStorage<PoolClient> {
  constructor(private readonly pool: Pool) {}
  execute(tx: PoolClient | null, operation: BudgetOperation, values: unknown[]) {
    return (tx ?? this.pool).query(statements[operation], values);
  }
  attribution = resolveBudgetAccount;
  accountPolicy = accountBudgetPolicy;
  accountRows = accountBudgetRows;
  async transaction<T>(tenantId: string, work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.execute(client, 'lockTenant', [tenantId]);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
