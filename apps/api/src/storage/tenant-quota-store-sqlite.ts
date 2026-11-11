import { MonthlyBudgetError, formatPicos } from '@keeco/usage';
import type { TenantQuotaEditor, QuotaActor } from '../tenant-quota-service.js';
import { tenantQuotaColumns } from '../tenant-quota-service.js';
import type { SqliteBudgetStorage, SqliteBudgetTransaction } from './budget-store-sqlite.js';
export function defaultTenantQuota(tenantId: string) {
  const now = new Date().toISOString();
  return {
    tenant_id: tenantId,
    max_users: 50,
    max_instances: 10,
    max_running_instances: 5,
    billing_cycle_day: 1,
    monthly_token_limit: '100000000',
    monthly_cost_limit_cents: 1000000,
    monthly_cost_limit: '10000.000000000000',
    member_monthly_token_limit: '0',
    member_monthly_cost_limit_cents: 0,
    member_monthly_cost_limit: '0.000000000000',
    created_at: now,
    updated_at: now
  };
}
export class SqliteTenantQuotaEditor implements TenantQuotaEditor<SqliteBudgetTransaction> {
  constructor(private readonly storage: SqliteBudgetStorage) {}
  transaction<T>(actor: QuotaActor, work: (tx: SqliteBudgetTransaction) => Promise<T>) {
    return this.storage.transaction(actor.tenantId, work);
  }
  async ensureOrganization(tx: SqliteBudgetTransaction, id: string) {
    if (
      !(
        await this.storage.database.query(
          "SELECT id FROM identity_tenants WHERE id=? AND kind='organization'",
          [id]
        )
      ).rows.length
    )
      throw new MonthlyBudgetError('quota_subject_unavailable', 404);
    if (!tx.get('tenant', id)) tx.save('tenant', id, defaultTenantQuota(id));
  }
  async get(tx: SqliteBudgetTransaction, id: string) {
    return tx.get('tenant', id);
  }
  async update(tx: SqliteBudgetTransaction, id: string, changes: Record<string, number>) {
    const before = tx.get('tenant', id);
    if (!before) throw new MonthlyBudgetError('billing_policy_unavailable', 503);
    const record = { ...before };
    for (const [key, value] of Object.entries(changes)) {
      if (!Object.values(tenantQuotaColumns).includes(key)) throw Error('invalid_quota_field');
      record[key] = key.endsWith('_token_limit') ? String(value) : value;
      // Match PostgreSQL's amount synchronization: unrelated edits retain precision.
      if (key.endsWith('_cost_limit_cents') && Number(before[key]) !== value)
        record[key.slice(0, -6)] = formatPicos(BigInt(value) * 10_000_000_000n);
    }
    tx.save('tenant', id, { ...record, updated_at: new Date().toISOString() });
  }
  refresh(tx: SqliteBudgetTransaction, id: string, refresh: { tenant: boolean; members: boolean }) {
    return this.storage.service.refreshCurrentLimitsInTransaction(tx, id, refresh);
  }
  async audit(tx: SqliteBudgetTransaction, actor: QuotaActor, payload: unknown) {
    tx.statements.push({
      sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES(?,?,'quota.tenant.update','monthly_quota',?,?,?)",
      params: [
        actor.tenantId,
        actor.userId,
        actor.tenantId,
        JSON.stringify(payload),
        new Date().toISOString()
      ]
    });
  }
}
