import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { AccountParticipationService } from '@keeco/identity';
import { allocateUsageCents, completeUsageBreakdownSql } from './usage-breakdown.js';
import { MonthlyBudgetService, billingPeriod, decimalToPicos, formatPicos } from '@keeco/usage';

/**
 * Usage statistics over the usage ledger (native + preserved legacy_* columns
 * from migration 0054). Implements the imported frontend's statistics
 * contract (`usageApi.tenantStatistics/selfStatistics`): totals, interval
 * trend, and opt-in breakdown sections. Historical imported rows and live
 * keeco rows aggregate together — one ledger, no dual authority.
 *
 * Uses the tenant's Shanghai billing cycle, current team hierarchy, original
 * currency amounts and CNY settlement amounts. Pinned live FX takes precedence;
 * imported history uses the legacy nearest-date exchange-rate selection.
 */

const SECTIONS = new Set([
  'totals',
  'trend_basic',
  'by_user',
  'by_model',
  'by_provider',
  'by_status',
  'by_operation',
  'by_agent',
  'by_instance',
  'by_application',
  'by_team',
  'by_api_key'
]);

const PLATFORM_SECTIONS = new Set([
  'totals',
  'trend_basic',
  'by_tenant',
  'by_model',
  'by_provider',
  'by_api_key'
]);

interface Range {
  readonly from: Date;
  readonly to: Date;
}

function parseRange(
  request: FastifyRequest,
  cycleDay: number
): {
  range: Range;
  interval: string;
  billingPeriod?: unknown;
} {
  const query = request.query as Record<string, string | undefined>;
  const currentBillingPeriod = { cycleDay, ...billingPeriod(new Date(), cycleDay) };
  const interval =
    query['interval'] === 'hour' || query['interval'] === 'month' ? query['interval'] : 'day';
  if (query['period'] === 'billing') {
    const period = billingPeriod(new Date(), cycleDay);
    return {
      range: { from: new Date(period.start), to: new Date(period.end) },
      interval: 'day',
      billingPeriod: {
        cycleDay,
        ...period
      }
    };
  }
  const month = query['month'];
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const start = new Date(`${month}-01T00:00:00+08:00`);
    const end = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1) - 8 * 3_600_000
    );
    return { range: { from: start, to: end }, interval, billingPeriod: currentBillingPeriod };
  }
  let from: Date | null = null;
  let to: Date | null = null;
  if (query['from']) {
    const parsed = Date.parse(query['from']);
    if (!Number.isNaN(parsed)) from = new Date(parsed);
  }
  if (query['to']) {
    const parsed = Date.parse(query['to']);
    if (!Number.isNaN(parsed)) to = new Date(parsed);
  }
  if (!from) {
    const days = Math.min(Math.max(Number(query['days'] ?? '30') || 30, 1), 366);
    from = new Date(Date.now() - days * 86_400_000);
  }
  if (!to) to = new Date();
  return { range: { from, to }, interval, billingPeriod: currentBillingPeriod };
}

function bucketExpression(interval: string): string {
  if (interval === 'hour')
    return `to_char(date_trunc('hour', e.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD"T"HH24:MI:SS')`;
  if (interval === 'month')
    return `to_char(date_trunc('month', e.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM')`;
  return `to_char(date_trunc('day', e.created_at AT TIME ZONE 'Asia/Shanghai'), 'YYYY-MM-DD')`;
}

export const ORIGINAL_COST = 'coalesce(e.cost_decimal,e.cost_micros::numeric/1000000)';
export const CNY_COST = `coalesce(reservation.actual_cost,CASE WHEN upper(trim(e.currency))='CNY' THEN ${ORIGINAL_COST} ELSE ${ORIGINAL_COST}*fx.rate END)`;
export const USAGE_FROM = `usage_events e
  LEFT JOIN monthly_quota_reservations reservation ON reservation.tenant_id=e.tenant_id AND reservation.request_id=e.request_id AND reservation.state='settled'
  LEFT JOIN LATERAL (SELECT rate FROM billing_currency_rates r
    WHERE r.base_currency=upper(e.currency) AND r.quote_currency='CNY'
    ORDER BY CASE WHEN r.rate_date<=(e.created_at AT TIME ZONE 'Asia/Shanghai')::date THEN 0 ELSE 1 END,
      CASE WHEN r.rate_date<=(e.created_at AT TIME ZONE 'Asia/Shanghai')::date THEN r.rate_date END DESC NULLS LAST,
      r.rate_date ASC LIMIT 1) fx ON upper(e.currency)<>'CNY'`;

// Native receipts keep cache buckets in usage_detail; migrated events use the
// legacy columns. Match the pricing protocol semantics without double counting.
const DETAIL_IMPLICIT =
  "coalesce((e.usage_detail->>'implicitCacheHitTokens')::bigint,CASE WHEN e.protocol LIKE 'anthropic.%' THEN 0 ELSE (e.usage_detail->>'cacheReadTokens')::bigint END)";
const DETAIL_EXPLICIT =
  "coalesce((e.usage_detail->>'explicitCacheReadTokens')::bigint,CASE WHEN e.protocol LIKE 'anthropic.%' THEN (e.usage_detail->>'cacheReadTokens')::bigint ELSE 0 END)";
const HAS_DETAIL_CACHE =
  "e.usage_detail ?| ARRAY['cacheReadTokens','implicitCacheHitTokens','explicitCacheReadTokens']";
const IMPLICIT_CACHE = `CASE WHEN ${HAS_DETAIL_CACHE} THEN coalesce(${DETAIL_IMPLICIT},0) ELSE coalesce(e.legacy_implicit_cache_hit_tokens,0) END`;
const EXPLICIT_CACHE = `CASE WHEN ${HAS_DETAIL_CACHE} THEN coalesce(${DETAIL_EXPLICIT},0) ELSE coalesce(e.legacy_explicit_cache_read_tokens,0) END`;
const CACHED = `CASE WHEN ${HAS_DETAIL_CACHE} THEN coalesce(${DETAIL_IMPLICIT},0)+coalesce(${DETAIL_EXPLICIT},0) ELSE coalesce(e.legacy_cached_tokens,0) END`;
const CREATED_CACHE =
  "coalesce((e.usage_detail->>'cacheWriteTokens')::bigint,coalesce(e.legacy_explicit_cache_create_5m_tokens,0)+coalesce(e.legacy_explicit_cache_create_1h_tokens,0))";

const UNPRICED = `(${ORIGINAL_COST} IS NULL OR nullif(trim(e.currency),'') IS NULL)`;
const MISSING_USAGE = "(e.error_code='usage_unavailable' OR e.legacy_has_usage IS FALSE)";
const TOTALS_SELECT = `
  count(*)::int AS request_count,
  coalesce(sum(e.prompt_tokens), 0)::float8 AS prompt_tokens,
  coalesce(sum(e.completion_tokens), 0)::float8 AS completion_tokens,
  coalesce(sum(e.total_tokens), 0)::float8 AS total_tokens,
  coalesce(sum(${CACHED}), 0)::float8 AS cached_tokens,
  coalesce(sum(${IMPLICIT_CACHE}), 0)::float8 AS implicit_cache_hit_tokens,
  coalesce(sum(${EXPLICIT_CACHE}), 0)::float8 AS explicit_cache_read_tokens,
  coalesce(sum(${CREATED_CACHE}),0)::float8 AS explicit_cache_create_tokens,
  round(coalesce(sum(${ORIGINAL_COST}),0),12)::text AS cost_decimal,
  round(coalesce(sum(${CNY_COST}),0),12)::text AS settled_cost,
  count(*) FILTER(WHERE ${UNPRICED})::int AS unpriced_count,
  count(*) FILTER(WHERE ${MISSING_USAGE})::int AS missing_usage_count,
  count(*) FILTER(WHERE NOT ${UNPRICED} AND ${CNY_COST} IS NULL)::int AS unconverted_count`;

interface TotalsRow {
  request_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  implicit_cache_hit_tokens: number;
  explicit_cache_read_tokens: number;
  explicit_cache_create_tokens: number;
  cost_decimal: string;
  settled_cost: string;
  unconverted_count: number;
  unpriced_count: number;
  missing_usage_count: number;
}

function toTotals(
  row: Omit<TotalsRow, 'cost_decimal'>,
  costByCurrency: unknown[],
  displayCents?: number
) {
  const costCents =
    displayCents ?? Number((decimalToPicos(row.settled_cost) + 5_000_000_000n) / 10_000_000_000n);
  return {
    requestCount: row.request_count,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    totalTokens: row.total_tokens,
    cachedTokens: row.cached_tokens,
    implicitCacheHitTokens: row.implicit_cache_hit_tokens,
    explicitCacheReadTokens: row.explicit_cache_read_tokens,
    explicitCacheCreateTokens: row.explicit_cache_create_tokens,
    unpricedRequestCount: row.unpriced_count,
    unconvertedRequestCount: row.unconverted_count,
    missingUsageRequestCount: row.missing_usage_count,
    pricingStatus:
      row.unpriced_count === 0
        ? 'complete'
        : row.unpriced_count === row.request_count
          ? 'unpriced'
          : 'partial',
    cost: row.settled_cost,
    costCents,
    costByCurrency
  };
}

type CurrencyRow = TotalsRow & { currency: string | null };
function currencyTotals(rows: CurrencyRow[]) {
  const merged = rows.reduce(
    (acc, row) => ({
      request_count: acc.request_count + row.request_count,
      prompt_tokens: acc.prompt_tokens + row.prompt_tokens,
      completion_tokens: acc.completion_tokens + row.completion_tokens,
      total_tokens: acc.total_tokens + row.total_tokens,
      cached_tokens: acc.cached_tokens + row.cached_tokens,
      implicit_cache_hit_tokens: acc.implicit_cache_hit_tokens + row.implicit_cache_hit_tokens,
      explicit_cache_read_tokens: acc.explicit_cache_read_tokens + row.explicit_cache_read_tokens,
      explicit_cache_create_tokens:
        acc.explicit_cache_create_tokens + row.explicit_cache_create_tokens,

      settled_cost: formatPicos(
        decimalToPicos(acc.settled_cost) + decimalToPicos(row.settled_cost)
      ),
      unconverted_count: acc.unconverted_count + row.unconverted_count,
      unpriced_count: acc.unpriced_count + row.unpriced_count,
      missing_usage_count: acc.missing_usage_count + row.missing_usage_count
    }),
    {
      request_count: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cached_tokens: 0,
      implicit_cache_hit_tokens: 0,
      explicit_cache_read_tokens: 0,
      explicit_cache_create_tokens: 0,
      settled_cost: '0',
      unconverted_count: 0,
      unpriced_count: 0,
      missing_usage_count: 0
    }
  );
  const costByCurrency = rows
    .filter((row) => row.currency?.trim() && row.unpriced_count < row.request_count)
    .map((row) => {
      const cents = Number((decimalToPicos(row.cost_decimal) + 5_000_000_000n) / 10_000_000_000n);
      return {
        currency: row.currency,
        cost: cents / 100,
        costCents: cents,
        costDecimal: row.cost_decimal
      };
    });
  return toTotals(merged, costByCurrency);
}

export function registerUsageStatisticsRoutes(
  app: FastifyInstance,
  pool: Pool,
  authorize: (actor: { id: string; tenantId: string }, permission: string) => Promise<boolean>,
  authorizePlatform?: (userId: string) => Promise<boolean>
): void {
  const handler =
    (scope: 'platform' | 'tenant' | 'self') =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const principal = request.sessionPrincipal;
      if (!principal) {
        return reply.code(401).send({
          error: { code: 'E100002', message: 'Authentication required', requestId: request.id }
        });
      }
      const allowed =
        scope === 'platform'
          ? principal.user.tenantId === '' && (await authorizePlatform?.(principal.user.id))
          : await authorize(
              principal.user,
              scope === 'self' ? 'usage.view_self' : 'usage.view_all'
            );
      if (!allowed)
        return reply
          .code(403)
          .send({ error: { code: 'forbidden', message: 'Usage permission required' } });
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
        const query = request.query as Record<string, string | undefined>;
        const platform = scope === 'platform';
        if (platform && (query.teamId || query.userId || query.accountId || query.period)) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: { code: 'unsupported_platform_filter' } });
        }
        // Platform scope can narrow to one enterprise; everything derived from
        // the shared WHERE clause (totals, trend, breakdowns, delivery health)
        // follows the filter. Tenant/self scopes stay pinned to their own
        // tenant and never accept this parameter.
        const platformTenantId =
          platform && query['tenantId'] !== undefined ? query['tenantId'].trim() : undefined;
        if (platformTenantId !== undefined && (!platformTenantId || platformTenantId.length > 64)) {
          await client.query('ROLLBACK');
          return reply.code(400).send({ error: { code: 'invalid_platform_tenant' } });
        }
        const wanted = new Set(
          (query['sections'] ?? 'totals')
            .split(',')
            .map((s) => s.trim())
            .filter((s) => (platform ? PLATFORM_SECTIONS : SECTIONS).has(s))
        );
        if (wanted.size === 0) wanted.add('totals');
        const quota = platform
          ? undefined
          : (
              await client.query('SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1', [
                principal.user.tenantId
              ])
            ).rows[0];
        const { range, interval, billingPeriod } = parseRange(
          request,
          quota?.billing_cycle_day ?? 1
        );

        const conditions: string[] = [
          platform ? '$1::text IS NULL' : 'e.tenant_id = $1',
          'e.created_at >= $2',
          'e.created_at < $3',
          'NOT coalesce(e.legacy_quota_exempt,false)'
        ];
        const params: unknown[] = [
          platform ? null : principal.user.tenantId,
          range.from.toISOString(),
          range.to.toISOString()
        ];
        if (scope === 'self') {
          const accountId = await new AccountParticipationService(pool).accountOfUser(
            principal.user.id
          );
          if (!accountId) {
            await client.query('ROLLBACK');
            return reply.code(403).send({ error: { code: 'account_authentication_required' } });
          }
          params.push(accountId);
          // Still restricted to this authorized source; account identity does not
          // grant access to another enterprise or reveal the person's private usage.
          conditions.push(`(e.account_id = $${params.length} OR (e.account_id IS NULL AND EXISTS (
          SELECT 1 FROM billing_account_subjects bs WHERE bs.user_id=e.subject_user_id
          AND bs.tenant_id=e.tenant_id AND bs.account_id=$${params.length})))`);
        } else if (query['accountId']) {
          params.push(query['accountId']);
          conditions.push(`(e.account_id = $${params.length} OR (e.account_id IS NULL AND EXISTS (
          SELECT 1 FROM billing_account_subjects bs WHERE bs.user_id=e.subject_user_id
          AND bs.tenant_id=e.tenant_id AND bs.account_id=$${params.length})))`);
        } else if (query['userId']) {
          params.push(query['userId']);
          conditions.push(`e.subject_user_id = $${params.length}`);
        }
        if (query['teamId']) {
          params.push(query['teamId']);
          conditions.push(`e.subject_user_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id IN (
          WITH RECURSIVE team_tree AS (SELECT id FROM teams WHERE id=$${params.length} AND tenant_id=$1 AND NOT deleted
            UNION SELECT child.id FROM teams child JOIN team_tree parent ON child.parent_team_id=parent.id
            WHERE child.tenant_id=$1 AND NOT child.deleted) SELECT id FROM team_tree))`);
        }
        if (platformTenantId) {
          params.push(platformTenantId);
          conditions.push(`e.tenant_id = $${params.length}`);
        }
        const where = conditions.join(' AND ');

        const response: Record<string, unknown> = {
          scope,
          ...(platform
            ? platformTenantId
              ? { tenantId: platformTenantId }
              : {}
            : { tenantId: principal.user.tenantId }),
          ...(scope === 'self' ? { userId: principal.user.id } : {}),
          from: range.from.toISOString(),
          to: range.to.toISOString(),
          ...(!platform && billingPeriod ? { billingPeriod } : {})
        };

        if (wanted.has('totals')) {
          const totals = await client.query<TotalsRow & { currency: string | null }>(
            `SELECT ${TOTALS_SELECT}, e.currency FROM ${USAGE_FROM} WHERE ${where} GROUP BY e.currency`,
            params
          );
          response['totals'] = currencyTotals(totals.rows);
        }

        async function currencyGroups(key: string, label: string, joins = '') {
          const result = await client.query<CurrencyRow & { id: string; label: string }>(
            `SELECT ${key} AS id, max(${label}) AS label, e.currency, ${TOTALS_SELECT}
             FROM ${USAGE_FROM} ${joins} WHERE ${where} GROUP BY 1,e.currency`,
            params
          );
          const groups = new Map<string, { label: string; rows: CurrencyRow[] }>();
          for (const row of result.rows) {
            const group = groups.get(row.id) ?? { label: row.label, rows: [] };
            group.rows.push(row);
            groups.set(row.id, group);
          }
          return Array.from(groups, ([id, group]) => ({
            id,
            label: group.label,
            ...currencyTotals(group.rows)
          }));
        }
        if (wanted.has('by_tenant')) {
          response.byTenant = await currencyGroups(
            'e.tenant_id',
            'coalesce(t.name,e.tenant_id)',
            'LEFT JOIN identity_tenants t ON t.id=e.tenant_id'
          );
        }
        if (platform && wanted.has('by_provider')) {
          response.byProvider = await currencyGroups(
            "coalesce(nullif(e.provider_id,''),'usage:unattributed-provider')",
            "coalesce(p.name,nullif(e.provider_id,''),'未归属供应商')",
            'LEFT JOIN model_providers p ON p.id=e.provider_id'
          );
        }
        if (platform && wanted.has('by_model')) {
          response.byModel = await currencyGroups(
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
          const displayCents = allocateUsageCents(trend.rows);
          const trendCurrencies = new Map(
            platform
              ? (await currencyGroups(bucketExpression(interval), "''::text")).map(
                  (row) => [row.id, row.costByCurrency] as const
                )
              : []
          );
          response['trend'] = trend.rows.map((row, index) => ({
            bucket: row.bucket,
            ...toTotals(
              row as unknown as TotalsRow,
              trendCurrencies.get(row.bucket) ?? [],
              displayCents[index]
            ),
            successCount: row.success_count,
            failureCount: row.failure_count,
            activeUserCount: row.active_user_count,
            latencyP50Ms: row.latency_p50_ms,
            latencyP95Ms: row.latency_p95_ms
          }));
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
          response[section.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = rows.rows.map(
            (row) => ({
              id: row.id,
              label: row.label,
              ...toTotals(row as unknown as TotalsRow, [])
            })
          );
        };

        if (wanted.has('by_user')) {
          const activeUsers = await client.query<{ count: number }>(
            `SELECT count(DISTINCT e.subject_user_id)::int AS count FROM ${USAGE_FROM} WHERE ${where}`,
            params
          );
          response['activeUserCount'] = activeUsers.rows[0]?.count ?? 0;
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
          const displayCents = allocateUsageCents(rows);
          response[dimension === 'model' ? 'byModel' : 'byAgent'] = rows.map((row, index) => ({
            id: row.id,
            label: row.label,
            ...toTotals(row as TotalsRow, [], displayCents[index])
          }));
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
          response['byApiKey'] = platform
            ? await currencyGroups("'usage:unattributed-api-key'::text", "'未归属 API Key'::text")
            : [];
        }

        const evidence = (
          await client.query(
            `SELECT max(e.created_at) AS last, max(e.created_at) FILTER(WHERE e.status='succeeded') AS successful,
           count(*) FILTER(WHERE ${MISSING_USAGE})::int AS missing_usage,
           count(*) FILTER(WHERE ${UNPRICED})::int AS unpriced,
           count(*) FILTER(WHERE NOT ${UNPRICED} AND ${CNY_COST} IS NULL)::int AS unconverted
           FROM ${USAGE_FROM} WHERE ${where}`,
            params
          )
        ).rows[0]!;
        const delivery = (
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
        const now = new Date();
        const age = (value: Date) =>
          Math.max(0, Math.floor((now.getTime() - value.getTime()) / 1000));
        response['meta'] = {
          generatedAt: now.toISOString(),
          dataFreshnessSeconds: evidence.last ? age(evidence.last) : null,
          sourceLagSeconds: delivery.oldest ? age(delivery.oldest) : 0,
          isRecalculating: false,
          hasMissingEvents: delivery.pending > 0,
          pendingDeliveryEvents: delivery.pending,
          failedDeliveryEvents: delivery.failed,
          unpricedRequestCount: evidence.unpriced,
          unconvertedRequestCount: evidence.unconverted,
          missingUsageRequestCount: evidence.missing_usage,
          ...(evidence.successful
            ? { lastSuccessfulEventAt: evidence.successful.toISOString() }
            : {}),
          healthStatus:
            evidence.unpriced || evidence.unconverted || evidence.missing_usage || delivery.pending
              ? 'degraded'
              : 'healthy'
        };
        if (scope === 'self' && billingPeriod && quota) {
          response['memberQuota'] = await new MonthlyBudgetService(pool).userViewInTransaction(
            client,
            principal.user.tenantId,
            principal.user.id,
            (billingPeriod as { key: string }).key
          );
        }
        await client.query('COMMIT');
        return reply.send(response);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    };

  app.get('/api/center/v1/usage/statistics', handler('platform'));
  app.get('/api/v1/usage/statistics', handler('tenant'));
  app.get('/api/self/v1/usage/statistics', handler('self'));
}
