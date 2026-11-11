import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { updateTenantMonthlyQuota } from '../monthly-quota-admin.js';
import { readTenantListSummaries } from '../tenant-list-summary.js';
import { tenantMutableFields, type TenantListFilter, type TenantStore } from './tenant-store.js';

export class PgTenantStore implements TenantStore {
  constructor(private readonly pool: Pool) {}
  async profile(id: string) {
    return (
      (
        await this.pool.query<{ id: string; name: string }>(
          'SELECT id,name FROM identity_tenants WHERE id=$1',
          [id]
        )
      ).rows[0] ?? null
    );
  }
  async updateProfile(actor: { tenantId: string; userId: string }, name: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const before = (
        await client.query('SELECT id,name FROM identity_tenants WHERE id=$1 FOR UPDATE', [
          actor.tenantId
        ])
      ).rows[0];
      if (!before) {
        await client.query('ROLLBACK');
        return null;
      }
      const updated = (
        await client.query<{ id: string; name: string }>(
          'UPDATE identity_tenants SET name=$2,updated_at=now() WHERE id=$1 RETURNING id,name',
          [actor.tenantId, name]
        )
      ).rows[0]!;
      await client.query(
        `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES($1,$2,$3,'enterprise.profile.updated','tenant',$2,$4,now())`,
        [
          newEntityId(),
          actor.tenantId,
          actor.userId,
          JSON.stringify({ before: before.name, after: updated.name })
        ]
      );
      await client.query('COMMIT');
      return updated;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  private filter(filter: TenantListFilter) {
    const values: unknown[] = [];
    const where = ["t.kind = 'organization'"];
    if (filter.id !== undefined) {
      values.push(filter.id);
      where.push(`t.id::text = $${values.length}`);
    }
    if (filter.search?.trim()) {
      values.push(filter.search.trim().toLowerCase());
      where.push(
        `(strpos(lower(t.name),$${values.length}) > 0 OR strpos(t.id::text,$${values.length}) > 0)`
      );
    }
    if (filter.status) {
      values.push(filter.status);
      where.push(`t.status = $${values.length}`);
    }
    return { predicate: where.join(' AND '), values };
  }
  async count(filter: TenantListFilter) {
    const { predicate, values } = this.filter(filter);
    return Number(
      (
        await this.pool.query(
          `SELECT count(*) AS total FROM identity_tenants t WHERE ${predicate}`,
          values
        )
      ).rows[0]?.total ?? 0
    );
  }
  async list(filter: TenantListFilter, pagination?: { limit: number; offset: number }) {
    const { predicate, values } = this.filter(filter);
    const column =
      filter.sort === 'name' ? 't.name' : filter.sort === 'status' ? 't.status' : 't.created_at';
    const direction = filter.order === 'asc' ? 'ASC' : 'DESC';
    let limit = '';
    if (pagination) {
      values.push(pagination.limit, pagination.offset);
      limit = ` LIMIT $${values.length - 1} OFFSET $${values.length}`;
    }
    return (
      await this.pool.query(
        `SELECT t.*, (SELECT count(*) FROM identity_users u WHERE u.tenant_id=t.id AND u.status <> 'deleted') AS member_count FROM identity_tenants t WHERE ${predicate} ORDER BY ${column} ${direction},t.id ASC${limit}`,
        values
      )
    ).rows;
  }
  summaries(ids: string[], includeAudit: boolean) {
    return readTenantListSummaries(this.pool, ids, includeAudit);
  }
  async get(id: string) {
    return (
      (await this.pool.query('SELECT * FROM identity_tenants WHERE id=$1', [id])).rows[0] ?? null
    );
  }
  async create(id: string, name: string, actorUserId: string) {
    return (
      await this.pool.query(
        `WITH created AS (INSERT INTO identity_tenants(id,name) VALUES($1,$2) RETURNING *),
      quota AS (INSERT INTO tenant_quotas(tenant_id) SELECT id FROM created ON CONFLICT DO NOTHING),
      audit AS (INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) SELECT $3,id,$4,'enterprise.created','tenant',id,'{}',now() FROM created)
      SELECT * FROM created`,
        [id, name, newEntityId(), actorUserId]
      )
    ).rows[0]!;
  }
  async update(id: string, changes: Record<string, unknown>, actorUserId: string) {
    const sets = ['updated_at=now()'];
    const params: unknown[] = [id];
    for (const [key, value] of Object.entries(changes)) {
      if (!tenantMutableFields.has(key)) throw new Error('invalid_tenant_field');
      params.push(value);
      sets.push(`${key}=$${params.length}`);
    }
    return (
      await this.pool.query(
        `WITH updated AS (UPDATE identity_tenants SET ${sets.join(', ')} WHERE id=$1 RETURNING *),
      audit AS (INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) SELECT $${params.length + 1},id,$${params.length + 2},'enterprise.updated','tenant',id,'{}',now() FROM updated)
      SELECT * FROM updated`,
        [...params, newEntityId(), actorUserId]
      )
    ).rows[0]!;
  }
  async suspend(id: string, reason: string, actorUserId: string) {
    return Boolean(
      (
        await this.pool.query(
          `WITH updated AS (UPDATE identity_tenants SET status='suspended',updated_at=now() WHERE id=$1 AND kind='organization' AND status='active' RETURNING *),
      audit AS (INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) SELECT $2,id,$3,'enterprise.suspended','tenant',id,$4::jsonb,now() FROM updated) SELECT * FROM updated`,
          [id, newEntityId(), actorUserId, JSON.stringify({ reason, acknowledged: true })]
        )
      ).rows[0]
    );
  }
  async quota(id: string) {
    if (
      !(
        await this.pool.query(
          "SELECT 1 FROM identity_tenants WHERE id=$1 AND kind='organization'",
          [id]
        )
      ).rowCount
    )
      return null;
    await this.pool.query(
      'INSERT INTO tenant_quotas(tenant_id) VALUES($1) ON CONFLICT DO NOTHING',
      [id]
    );
    return (
      (await this.pool.query('SELECT * FROM tenant_quotas WHERE tenant_id=$1', [id])).rows[0] ??
      null
    );
  }
  updateQuota(
    actor: { tenantId: string; userId: string },
    body: Record<string, unknown>,
    audit: { reason: string; acknowledged: true }
  ) {
    return updateTenantMonthlyQuota(this.pool, actor, body, audit);
  }
}
