import { readModelUsageHistory, type UsageHistorySubject } from './model-usage-history.js';
import type { ModelUsageHistoryQuery } from '@keeco/contracts/model-usage';
import type { Pool, PoolClient } from 'pg';
import { AccountParticipationService } from '@keeco/identity';
import { MonthlyBudgetService } from '@keeco/usage';
import { completeUsageBreakdownSql } from '../usage-breakdown.js';
import type { CurrencyRow, TotalsRow } from '../usage-statistics-projection.js';
import {
  TOTALS_SELECT,
  USAGE_FROM,
  CNY_COST,
  UNPRICED,
  MISSING_USAGE,
  bucketExpression
} from './usage-statistics-sql.js';
import type {
  UsageStatisticsStore,
  UsageStatisticsSnapshot,
  UsageStatisticsFilter,
  UsageStatisticsData,
  UsageDimension
} from './usage-statistics-store.js';

export class PgUsageStatisticsStore implements UsageStatisticsStore {
  constructor(private readonly pool: Pool) {}
  async snapshot<T>(work: (view: UsageStatisticsSnapshot) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const result = await work(new PgUsageStatisticsSnapshot(this.pool, client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
class PgUsageStatisticsSnapshot implements UsageStatisticsSnapshot {
  constructor(
    private readonly pool: Pool,
    private readonly client: PoolClient
  ) {}
  async history(tenantId: string, subject: UsageHistorySubject, filters: ModelUsageHistoryQuery) {
    return readModelUsageHistory(
      'postgresql',
      async (sql, params) => (await this.client.query(sql, params)).rows,
      tenantId,
      subject,
      filters
    );
  }
  async cycleDay(tenantId: string) {
    return (
      (
        await this.client.query('SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1', [
          tenantId
        ])
      ).rows[0]?.billing_cycle_day ?? null
    );
  }
  async selfFilter(_tenantId: string, userId: string) {
    const accountId = await new AccountParticipationService(this.pool).accountOfUser(userId);
    return accountId ? { accountId } : null;
  }
  memberQuota(tenantId: string, userId: string, period: string) {
    return new MonthlyBudgetService(this.pool).userViewInTransaction(
      this.client,
      tenantId,
      userId,
      period
    );
  }
  async read(
    filter: UsageStatisticsFilter,
    wanted: Set<string>,
    interval: string,
    platform: boolean
  ): Promise<UsageStatisticsData> {
    const client = this.client;
    const data: UsageStatisticsData = {
      totals: [],
      currencies: {},
      breakdowns: {},
      trend: [],
      trendCurrencies: [],
      activeUsers: 0,
      evidence: { last: null, successful: null, missing_usage: 0, unpriced: 0, unconverted: 0 },
      delivery: { pending: 0, failed: 0, oldest: null }
    };
    const conditions: string[] = [
      filter.tenantId === null ? '$1::text IS NULL' : 'e.tenant_id = $1',
      'e.created_at >= $2',
      'e.created_at < $3',
      'NOT coalesce(e.legacy_quota_exempt,false)'
    ];
    const params: unknown[] = [filter.tenantId, filter.from, filter.to];
    if (filter.accountId) {
      params.push(filter.accountId);
      conditions.push(`(e.account_id = $${params.length} OR (e.account_id IS NULL AND EXISTS (
          SELECT 1 FROM billing_account_subjects bs WHERE bs.user_id=e.subject_user_id
          AND bs.tenant_id=e.tenant_id AND bs.account_id=$${params.length})))`);
    } else if (filter.userId) {
      params.push(filter.userId);
      conditions.push(`e.subject_user_id = $${params.length}`);
    }
    if (filter.teamId) {
      params.push(filter.teamId);
      conditions.push(`e.subject_user_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id IN (
          WITH RECURSIVE team_tree AS (SELECT id FROM teams WHERE id=$${params.length} AND tenant_id=$1 AND NOT deleted
            UNION SELECT child.id FROM teams child JOIN team_tree parent ON child.parent_team_id=parent.id
            WHERE child.tenant_id=$1 AND NOT child.deleted) SELECT id FROM team_tree))`);
    }
    const where = conditions.join(' AND ');

    if (wanted.has('totals')) {
      const totals = await client.query<TotalsRow & { currency: string | null }>(
        `SELECT ${TOTALS_SELECT}, e.currency FROM ${USAGE_FROM} WHERE ${where} GROUP BY e.currency`,
        params
      );
      data.totals = totals.rows;
    }

    async function currencyGroups(key: string, label: string, joins = '') {
      const result = await client.query<CurrencyRow & { id: string; label: string }>(
        `SELECT ${key} AS id, max(${label}) AS label, e.currency, ${TOTALS_SELECT}
             FROM ${USAGE_FROM} ${joins} WHERE ${where} GROUP BY 1,e.currency`,
        params
      );
      return result.rows;
    }
    if (wanted.has('by_tenant')) {
      data.currencies.tenant = await currencyGroups(
        'e.tenant_id',
        'coalesce(t.name,e.tenant_id)',
        'LEFT JOIN identity_tenants t ON t.id=e.tenant_id'
      );
    }
    if (platform && wanted.has('by_provider')) {
      data.currencies.provider = await currencyGroups(
        "coalesce(nullif(e.provider_id,''),'usage:unattributed-provider')",
        "coalesce(p.name,nullif(e.provider_id,''),'未归属供应商')",
        'LEFT JOIN model_providers p ON p.id=e.provider_id'
      );
    }
    if (platform && wanted.has('by_model')) {
      data.currencies.model = await currencyGroups(
        "coalesce(nullif(e.model_catalog_id,''),nullif(e.model_id,''),'usage:unattributed-model')",
        "coalesce(nullif(m.name->>'zh',''),nullif(m.name->>'en',''),nullif(e.model_id,''),'未记录模型')",
        'LEFT JOIN models m ON m.id=e.model_catalog_id'
      );
    }
    if (wanted.has('trend_basic')) {
      const trend = await client.query(
        `SELECT ${bucketExpression(interval)} AS bucket,
                ${TOTALS_SELECT},
                count(*) FILTER (WHERE e.status = 'succeeded')::int AS success_count,
                count(*) FILTER (WHERE e.status = 'failed')::int AS failure_count,
                count(DISTINCT e.subject_user_id)::int AS active_user_count,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY e.legacy_latency_ms)::int AS latency_p50_ms,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY e.legacy_latency_ms)::int AS latency_p95_ms
           FROM ${USAGE_FROM}
          WHERE ${where}
          GROUP BY 1
          ORDER BY 1`,
        params
      );
      data.trend = trend.rows;
      if (platform)
        data.trendCurrencies = await currencyGroups(bucketExpression(interval), "''::text");
    }

    const breakdown = async (
      section: string,
      column: string,
      labelJoin: string,
      labelColumn: string
    ): Promise<void> => {
      if (!wanted.has(section)) return;
      const rows = await client.query(
        `SELECT e.${column} AS id, coalesce(${labelColumn}, e.${column}) AS label, ${TOTALS_SELECT}
           FROM ${USAGE_FROM} ${labelJoin}
          WHERE ${where} AND e.${column} IS NOT NULL
          GROUP BY e.${column}, coalesce(${labelColumn}, e.${column})
          ORDER BY total_tokens DESC
          LIMIT 100`,
        params
      );
      data.breakdowns[section.slice(3) as UsageDimension] = rows.rows;
    };

    if (wanted.has('by_user')) {
      const activeUsers = await client.query<{ count: number }>(
        `SELECT count(DISTINCT e.subject_user_id)::int AS count FROM ${USAGE_FROM} WHERE ${where}`,
        params
      );
      data.activeUsers = activeUsers.rows[0]?.count ?? 0;
    }
    await breakdown(
      'by_user',
      'subject_user_id',
      'LEFT JOIN identity_users u ON u.id = e.subject_user_id',
      `u.display_name`
    );
    const completeBreakdown = async (dimension: 'agent' | 'model') => {
      if (!wanted.has(`by_${dimension}`)) return;
      const column =
        dimension === 'agent'
          ? "NULLIF(e.legacy_agent_id,'')"
          : "coalesce(NULLIF(e.model_catalog_id,''),NULLIF(e.model_id,''))";
      const label =
        dimension === 'agent'
          ? "NULLIF(e.legacy_agent_name,'')"
          : "coalesce(NULLIF(m.name->>'zh',''),NULLIF(m.name->>'en',''),NULLIF(e.model_id,''))";
      const join = dimension === 'model' ? 'LEFT JOIN models m ON m.id=e.model_catalog_id' : '';
      const rows = (
        await client.query(
          completeUsageBreakdownSql(
            `SELECT ${column} AS id,
          max(${label}) AS label, ${TOTALS_SELECT} FROM ${USAGE_FROM} ${join}
          WHERE ${where} GROUP BY ${column}`,
            dimension
          ),
          params
        )
      ).rows;
      data.breakdowns[dimension] = rows;
    };
    if (!platform) await completeBreakdown('model');
    await completeBreakdown('agent');
    if (!platform)
      await breakdown(
        'by_provider',
        'provider_id',
        'LEFT JOIN model_providers p ON p.id = e.provider_id',
        `p.name`
      );
    await breakdown('by_status', 'status', '', `e.status`);
    await breakdown('by_operation', 'legacy_operation', '', `e.legacy_operation`);

    await breakdown('by_instance', 'legacy_instance_id', '', `e.legacy_instance_id`);
    await breakdown('by_application', 'legacy_application_id', '', `e.legacy_application_id`);
    await breakdown('by_team', 'legacy_team_id', '', `e.legacy_team_id`);
    if (wanted.has('by_api_key')) {
      // The legacy usage ledger carries no API-key attribution column; an
      // honest empty beats a fabricated one.
      data.currencies.api_key = platform
        ? await currencyGroups("'usage:unattributed-api-key'::text", "'未归属 API Key'::text")
        : [];
    }

    data.evidence = (
      await client.query(
        `SELECT max(e.created_at) AS last, max(e.created_at) FILTER(WHERE e.status='succeeded') AS successful,
           count(*) FILTER(WHERE ${MISSING_USAGE})::int AS missing_usage,
           count(*) FILTER(WHERE ${UNPRICED})::int AS unpriced,
           count(*) FILTER(WHERE NOT ${UNPRICED} AND ${CNY_COST} IS NULL)::int AS unconverted
           FROM ${USAGE_FROM} WHERE ${where}`,
        params
      )
    ).rows[0]!;
    data.delivery = (
      await client.query(
        `SELECT count(*)::int AS pending,count(*) FILTER(WHERE attempts>0)::int AS failed,
           min(created_at) AS oldest FROM (SELECT created_at, attempts, event->>'tenantId' AS tenant_id,
           event->>'accountId' AS account_id,event->>'subjectUserId' AS subject_user_id,
           event->>'requestId' AS request_id,false AS legacy_quota_exempt FROM usage_outbox) e
           WHERE ${where} AND NOT EXISTS(SELECT 1 FROM usage_events delivered WHERE
           delivered.tenant_id=e.tenant_id AND delivered.request_id=e.request_id)`,
        params
      )
    ).rows[0]!;

    return data;
  }
}
