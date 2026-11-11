import { SqliteUsageStatisticsStore } from './usage-statistics-store-sqlite.js';
import { currencyTotals } from '../usage-statistics-projection.js';
import { tenantSummary } from '../tenant-summary-projection.js';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage/local';
import { SqliteBudgetStorage } from './budget-store-sqlite.js';
import { SqliteTenantQuotaEditor, defaultTenantQuota } from './tenant-quota-store-sqlite.js';
import { updateTenantQuota } from '../tenant-quota-service.js';
import {
  tenantMutableFields,
  type TenantListFilter,
  type TenantRow,
  type TenantStore
} from './tenant-store.js';

export class SqliteTenantStore implements TenantStore {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly budget: SqliteBudgetStorage
  ) {}
  static async open(db: SqliteDatabase) {
    await db.migrate('tenant-administration', 1, [
      ...[
        "tenant_identifier TEXT NOT NULL DEFAULT ''",
        "enterprise_domain TEXT NOT NULL DEFAULT ''",
        "manager_emails TEXT NOT NULL DEFAULT '[]'",
        "plan TEXT NOT NULL DEFAULT 'standard'",
        "region TEXT NOT NULL DEFAULT 'cn-north'",
        "default_language TEXT NOT NULL DEFAULT 'zh-CN'",
        'data_retention_days INTEGER NOT NULL DEFAULT 365',
        "model_group TEXT NOT NULL DEFAULT 'default'",
        "agent_visibility TEXT NOT NULL DEFAULT 'tenant'",
        "connector_scope TEXT NOT NULL DEFAULT 'tenant'",
        'sso_required INTEGER NOT NULL DEFAULT 0',
        "api_key_policy TEXT NOT NULL DEFAULT 'standard'",
        'audit_retention_days INTEGER NOT NULL DEFAULT 90',
        'sensitive_config_lock INTEGER NOT NULL DEFAULT 0',
        'workspace_limit INTEGER NOT NULL DEFAULT 10',
        "updated_at TEXT NOT NULL DEFAULT ''"
      ].map((column) => ({ sql: `ALTER TABLE identity_tenants ADD COLUMN ${column}` })),
      { sql: 'UPDATE identity_tenants SET updated_at=created_at' }
    ]);
    const budget = await SqliteBudgetStorage.open(db);
    const tenants = (await db.query("SELECT id FROM identity_tenants WHERE kind='organization'"))
      .rows;
    for (const row of tenants) {
      const id = String(row.id);
      await budget.transaction(id, async (tx) => {
        if (!tx.get('tenant', id)) tx.save('tenant', id, defaultTenantQuota(id));
      });
    }
    return new SqliteTenantStore(db, budget);
  }
  private view(row: TenantRow): TenantRow {
    return {
      ...row,
      manager_emails: JSON.parse(String(row.manager_emails)),
      sso_required: Boolean(row.sso_required),
      sensitive_config_lock: Boolean(row.sensitive_config_lock)
    };
  }
  private audit(
    id: string,
    actorUserId: string,
    action: string,
    payload: unknown = {}
  ): SqliteStatement {
    return {
      sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES(?,?,?,'tenant',?,?,?)",
      params: [id, actorUserId, action, id, JSON.stringify(payload), new Date().toISOString()]
    };
  }
  async profile(id: string) {
    const row = (await this.db.query('SELECT id,name FROM identity_tenants WHERE id=?', [id]))
      .rows[0];
    return row ? { id: String(row.id), name: String(row.name) } : null;
  }
  async updateProfile(actor: { tenantId: string; userId: string }, name: string) {
    return this.db.coordinate('tenant:' + actor.tenantId, async () => {
      const before = await this.profile(actor.tenantId);
      if (!before) return null;
      await this.db.transaction([
        {
          sql: 'UPDATE identity_tenants SET name=?,updated_at=? WHERE id=?',
          params: [name, new Date().toISOString(), actor.tenantId],
          expectRows: 1
        },
        this.audit(actor.tenantId, actor.userId, 'enterprise.profile.updated', {
          before: before.name,
          after: name
        })
      ]);
      return { id: actor.tenantId, name };
    });
  }
  private filter(filter: TenantListFilter) {
    const params: string[] = [];
    const where = ["t.kind='organization'"];
    if (filter.id !== undefined) {
      params.push(filter.id);
      where.push('t.id=?');
    }
    if (filter.search?.trim()) {
      const search = filter.search.trim().toLowerCase();
      params.push(search, search);
      where.push('(instr(lower(t.name),?)>0 OR instr(t.id,?)>0)');
    }
    if (filter.status) {
      params.push(filter.status);
      where.push('t.status=?');
    }
    return { predicate: where.join(' AND '), params };
  }
  async count(filter: TenantListFilter) {
    const { predicate, params } = this.filter(filter);
    return Number(
      (
        await this.db.query(
          `SELECT count(*) AS total FROM identity_tenants t WHERE ${predicate}`,
          params
        )
      ).rows[0]?.total ?? 0
    );
  }
  async list(filter: TenantListFilter, pagination?: { limit: number; offset: number }) {
    const { predicate, params } = this.filter(filter);
    const column =
      filter.sort === 'name' ? 't.name' : filter.sort === 'status' ? 't.status' : 't.created_at';
    const direction = filter.order === 'asc' ? 'ASC' : 'DESC';
    const rows = (
      await this.db.query(
        `SELECT t.*, (SELECT count(*) FROM identity_users u WHERE u.tenant_id=t.id AND u.status <> 'deleted') AS member_count FROM identity_tenants t WHERE ${predicate} ORDER BY ${column} ${direction},t.id ASC${pagination ? ' LIMIT ? OFFSET ?' : ''}`,
        pagination ? [...params, pagination.limit, pagination.offset] : params
      )
    ).rows;
    return rows.map((row) => this.view(row));
  }
  async summaries(ids: string[], includeAudit: boolean) {
    const result = new Map<string, Record<string, unknown>>();
    if (!ids.length) return result;
    const local = new Date(Date.now() + 8 * 3_600_000);
    const from = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 8 * 3_600_000
    ).toISOString();
    const to = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - 8 * 3_600_000
    ).toISOString();
    const hasRuns = !!(
      await this.db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_runs'")
    ).rows.length;
    await new SqliteUsageStatisticsStore(this.db).snapshot(async (view) => {
      for (const id of ids) {
        const data = await view.read({ tenantId: id, from, to }, new Set(['totals']), 'day', false);
        const totals = currencyTotals(data.totals);
        const members = Number(
          (
            await this.db.query(
              `SELECT count(DISTINCT coalesce(nullif(json_extract(e.record,'$.accountId'),''),
          (SELECT bs.account_id FROM billing_account_subjects bs WHERE bs.tenant_id=e.tenant_id AND bs.user_id=json_extract(e.record,'$.subjectUserId')),nullif(json_extract(e.record,'$.subjectUserId'),''))) AS n FROM usage_events e WHERE e.tenant_id=? AND e.created_at>=? AND e.created_at<?`,
              [id, from, to]
            )
          ).rows[0]!.n
        );
        const runs = hasRuns
          ? (
              await this.db.query(
                "SELECT sum(status='running') AS running,sum(status='pending') AS pending FROM agent_runs WHERE tenant_id=? AND status IN('running','pending')",
                [id]
              )
            ).rows[0]
          : null;
        const audit = includeAudit
          ? (
              await this.db.query(
                "SELECT seq,coalesce(actor_subject_id,actor_user_id) AS actor_id,action,resource_type,resource_id,created_at FROM identity_audit_log WHERE tenant_id=? OR (resource_type='tenant' AND resource_id=?) ORDER BY created_at DESC,seq DESC LIMIT 1",
                [id, id]
              )
            ).rows[0]
          : undefined;
        result.set(
          id,
          tenantSummary(
            id,
            {
              activeMembers: members,
              tokens: totals.totalTokens,
              cost: totals.cost,
              unknownCost: totals.unpricedRequestCount > 0 || totals.unconvertedRequestCount > 0,
              missingUsage: totals.missingUsageRequestCount > 0
            },
            hasRuns
              ? { running: Number(runs?.running ?? 0), pending: Number(runs?.pending ?? 0) }
              : null,
            audit
              ? {
                  id: String(audit.seq),
                  actorId: audit.actor_id ? String(audit.actor_id) : null,
                  action: String(audit.action),
                  resourceType: String(audit.resource_type),
                  resourceId: String(audit.resource_id),
                  createdAt: new Date(String(audit.created_at))
                }
              : null
          )
        );
      }
    });
    return result;
  }
  async get(id: string) {
    const row = (await this.db.query('SELECT * FROM identity_tenants WHERE id=?', [id])).rows[0];
    return row ? this.view(row) : null;
  }
  async create(id: string, name: string, actorUserId: string) {
    const now = new Date().toISOString();
    await this.budget.transaction(id, async (tx) => {
      tx.save('tenant', id, defaultTenantQuota(id));
      tx.statements.push(
        {
          sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at,updated_at) VALUES(?,?,'organization','active',?,?)",
          params: [id, name, now, now]
        },
        this.audit(id, actorUserId, 'enterprise.created')
      );
    });
    return (await this.get(id))!;
  }
  async update(id: string, changes: Record<string, unknown>, actorUserId: string) {
    const sets = ['updated_at=?'];
    const params: (string | number | null)[] = [new Date().toISOString()];
    for (const [key, value] of Object.entries(changes)) {
      if (!tenantMutableFields.has(key)) throw new Error('invalid_tenant_field');
      sets.push(`${key}=?`);
      if (typeof value === 'boolean') params.push(Number(value));
      else if (typeof value === 'string' || typeof value === 'number' || value === null)
        params.push(value);
      else throw new Error('invalid_tenant_value');
    }
    await this.db.transaction([
      {
        sql: `UPDATE identity_tenants SET ${sets.join(',')} WHERE id=?`,
        params: [...params, id],
        expectRows: 1
      },
      this.audit(id, actorUserId, 'enterprise.updated')
    ]);
    return (await this.get(id))!;
  }
  async suspend(id: string, reason: string, actorUserId: string) {
    return this.db.coordinate('tenant:' + id, async () => {
      const current = await this.get(id);
      if (current?.kind !== 'organization' || current.status !== 'active') return false;
      await this.db.transaction([
        {
          sql: "UPDATE identity_tenants SET status='suspended',updated_at=? WHERE id=? AND kind='organization' AND status='active'",
          params: [new Date().toISOString(), id],
          expectRows: 1
        },
        this.audit(id, actorUserId, 'enterprise.suspended', { reason, acknowledged: true })
      ]);
      return true;
    });
  }
  async quota(id: string): Promise<TenantRow | null> {
    if ((await this.get(id))?.kind !== 'organization') return null;
    return this.budget.transaction(id, async (tx) => tx.get('tenant', id) ?? null);
  }
  updateQuota(
    actor: { tenantId: string; userId: string },
    body: Record<string, unknown>,
    audit: { reason: string; acknowledged: true }
  ): Promise<TenantRow> {
    return updateTenantQuota(new SqliteTenantQuotaEditor(this.budget), actor, body, audit);
  }
}
