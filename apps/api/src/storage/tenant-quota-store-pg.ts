import type { Pool, PoolClient } from 'pg';
import { MonthlyBudgetError, MonthlyBudgetService } from '@keeco/usage';
import { newEntityId } from '@keeco/ids';
import type { TenantQuotaEditor, QuotaActor } from '../tenant-quota-service.js';
import { tenantQuotaColumns } from '../tenant-quota-service.js';
export class PgTenantQuotaEditor implements TenantQuotaEditor<PoolClient> {
  constructor(private readonly pool: Pool) {}
  async transaction<T>(actor: QuotaActor, work: (tx: PoolClient) => Promise<T>) {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
        actor.tenantId
      ]);
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      tx.release();
    }
  }
  async ensureOrganization(tx: PoolClient, id: string) {
    if (
      !(
        await tx.query(
          "SELECT id FROM identity_tenants WHERE id=$1 AND kind='organization' FOR KEY SHARE",
          [id]
        )
      ).rowCount
    )
      throw new MonthlyBudgetError('quota_subject_unavailable', 404);
    await tx.query('INSERT INTO tenant_quotas(tenant_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
  }
  async get(tx: PoolClient, id: string) {
    return (await tx.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [id])).rows[0];
  }
  async update(tx: PoolClient, id: string, changes: Record<string, number>) {
    const values: (string | number)[] = [id];
    const columns: string[] = [];
    for (const [key, value] of Object.entries(changes)) {
      if (!Object.values(tenantQuotaColumns).includes(key)) throw Error('invalid_quota_field');
      values.push(value);
      columns.push(`${key}=$${values.length}`);
    }
    await tx.query(
      `UPDATE tenant_quotas SET ${columns.join(',')},updated_at=now() WHERE tenant_id=$1`,
      values
    );
  }
  refresh(tx: PoolClient, id: string, refresh: { tenant: boolean; members: boolean }) {
    return new MonthlyBudgetService(this.pool).refreshCurrentLimitsInTransaction(tx, id, refresh);
  }
  async audit(tx: PoolClient, actor: QuotaActor, payload: unknown) {
    await tx.query(
      `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,$3,'quota.tenant.update','monthly_quota',$2,$4,now())`,
      [newEntityId(), actor.tenantId, actor.userId, JSON.stringify(payload)]
    );
  }
}

import { updateTenantQuota } from '../tenant-quota-service.js';
/** Both management surfaces update the same ledger under the dispatch lock. */
export async function updateTenantMonthlyQuota(
  pool: Pool,
  actor: QuotaActor,
  body: Record<string, unknown>,
  platformConfirmation?: { reason: string; acknowledged: true }
) {
  return updateTenantQuota(new PgTenantQuotaEditor(pool), actor, body, platformConfirmation);
}
