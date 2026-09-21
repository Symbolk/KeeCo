import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';

/**
 * Usage statistics over the usage ledger (native + preserved legacy_* columns
 * from migration 0054). Implements the imported frontend's statistics
 * contract (`usageApi.tenantStatistics/selfStatistics`): totals, interval
 * trend, and opt-in breakdown sections. Historical imported rows and live
 * keeco rows aggregate together — one ledger, no dual authority.
 *
 * Scope honesty: team filtering filters `legacy_team_id` (preserved verbatim);
 * keeco has no teams domain yet (identity-rbac-target-design D5), and the
 * legacy ledger's team_id is all-NULL, so team-scoped statistics are an
 * honest empty. `period=billing` uses cycle day 5 — the legacy tenant quota
 * row (billing_cycle_day=5) is not yet migrated into a keeco quota plan;
 * documented here as the single divergence until the quota domain lands.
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

const BILLING_CYCLE_DAY = 5;

interface Range {
  readonly from: Date;
  readonly to: Date;
}

function parseRange(request: FastifyRequest): {
  range: Range;
  interval: string;
  billingPeriod?: unknown;
} {
  const query = request.query as Record<string, string | undefined>;
  const interval =
    query['interval'] === 'hour' || query['interval'] === 'month' ? query['interval'] : 'day';
  if (query['period'] === 'billing') {
    const now = new Date();
    let start: Date;
    if (now.getUTCDate() >= BILLING_CYCLE_DAY) {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), BILLING_CYCLE_DAY));
    } else {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, BILLING_CYCLE_DAY));
    }
    const end = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, BILLING_CYCLE_DAY)
    );
    return {
      range: { from: start, to: end },
      interval: 'day',
      billingPeriod: {
        cycleDay: BILLING_CYCLE_DAY,
        key: `${start.toISOString().slice(0, 10)}_${end.toISOString().slice(0, 10)}`,
        start: start.toISOString(),
        end: end.toISOString()
      }
    };
  }
  const month = query['month'];
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const start = new Date(`${month}-01T00:00:00Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    return { range: { from: start, to: end }, interval };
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
  return { range: { from, to }, interval };
}

function bucketExpression(interval: string): string {
  if (interval === 'hour') return `to_char(date_trunc('hour', created_at), 'YYYY-MM-DD"-HH24"')`;
  if (interval === 'month') return `to_char(date_trunc('month', created_at), 'YYYY-MM')`;
  return `to_char(date_trunc('day', created_at), 'YYYY-MM-DD')`;
}

const TOTALS_SELECT = `
  count(*)::int AS request_count,
  coalesce(sum(e.prompt_tokens), 0)::float8 AS prompt_tokens,
  coalesce(sum(e.completion_tokens), 0)::float8 AS completion_tokens,
  coalesce(sum(e.total_tokens), 0)::float8 AS total_tokens,
  coalesce(sum(e.legacy_cached_tokens), 0)::float8 AS cached_tokens,
  coalesce(sum(e.legacy_implicit_cache_hit_tokens), 0)::float8 AS implicit_cache_hit_tokens,
  coalesce(sum(e.legacy_explicit_cache_read_tokens), 0)::float8 AS explicit_cache_read_tokens,
  coalesce(sum(e.legacy_explicit_cache_create_5m_tokens), 0)::float8 + coalesce(sum(e.legacy_explicit_cache_create_1h_tokens), 0)::float8 AS explicit_cache_create_tokens,
  coalesce(sum(e.cost_micros), 0)::float8 AS cost_micros`;

interface TotalsRow {
  request_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  implicit_cache_hit_tokens: number;
  explicit_cache_read_tokens: number;
  explicit_cache_create_tokens: number;
  cost_micros: number;
}

function toTotals(row: TotalsRow, costByCurrency: unknown[]): Record<string, unknown> {
  const costCents = Math.round(row.cost_micros / 10_000);
  return {
    requestCount: row.request_count,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    totalTokens: row.total_tokens,
    cachedTokens: row.cached_tokens,
    implicitCacheHitTokens: row.implicit_cache_hit_tokens,
    explicitCacheReadTokens: row.explicit_cache_read_tokens,
    explicitCacheCreateTokens: row.explicit_cache_create_tokens,
    cost: costCents / 100,
    costCents,
    costByCurrency
  };
}

export function registerUsageStatisticsRoutes(app: FastifyInstance, pool: Pool): void {
  const handler =
    (scope: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      const principal = request.sessionPrincipal;
      if (!principal) {
        return reply.code(401).send({
          error: { code: 'E100002', message: 'Authentication required', requestId: request.id }
        });
      }
      const query = request.query as Record<string, string | undefined>;
      const wanted = new Set(
        (query['sections'] ?? 'totals')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => SECTIONS.has(s))
      );
      if (wanted.size === 0) wanted.add('totals');
      const { range, interval, billingPeriod } = parseRange(request);

      const conditions: string[] = ['e.tenant_id = $1', 'e.created_at >= $2', 'e.created_at < $3'];
      const params: unknown[] = [
        principal.user.tenantId,
        range.from.toISOString(),
        range.to.toISOString()
      ];
      if (scope === 'self') {
        params.push(principal.user.id);
        conditions.push(`e.subject_user_id = $${params.length}`);
      } else if (query['userId']) {
        params.push(query['userId']);
        conditions.push(`e.subject_user_id = $${params.length}`);
      }
      if (query['teamId']) {
        params.push(query['teamId']);
        conditions.push(`e.legacy_team_id = $${params.length}`);
      }
      const where = conditions.join(' AND ');

      const response: Record<string, unknown> = {
        tenantId: principal.user.tenantId,
        ...(scope === 'self' ? { userId: principal.user.id, scope: 'self' } : { scope: 'tenant' }),
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        ...(billingPeriod ? { billingPeriod } : {})
      };

      if (wanted.has('totals')) {
        const totals = await pool.query<TotalsRow & { currency: string | null }>(
          `SELECT ${TOTALS_SELECT}, currency FROM usage_events e WHERE ${where} GROUP BY e.currency`,
          params
        );
        const merged = totals.rows.reduce(
          (acc, row) => ({
            request_count: acc.request_count + row.request_count,
            prompt_tokens: acc.prompt_tokens + row.prompt_tokens,
            completion_tokens: acc.completion_tokens + row.completion_tokens,
            total_tokens: acc.total_tokens + row.total_tokens,
            cached_tokens: acc.cached_tokens + row.cached_tokens,
            implicit_cache_hit_tokens:
              acc.implicit_cache_hit_tokens + row.implicit_cache_hit_tokens,
            explicit_cache_read_tokens:
              acc.explicit_cache_read_tokens + row.explicit_cache_read_tokens,
            explicit_cache_create_tokens:
              acc.explicit_cache_create_tokens + row.explicit_cache_create_tokens,
            cost_micros: acc.cost_micros + row.cost_micros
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
            cost_micros: 0
          }
        );
        const costByCurrency = totals.rows
          .filter((row) => row.currency)
          .map((row) => {
            const cents = Math.round(row.cost_micros / 10_000);
            return { currency: row.currency, cost: cents / 100, costCents: cents };
          });
        response['totals'] = toTotals(merged, costByCurrency);
      }

      if (wanted.has('trend_basic')) {
        const trend = await pool.query(
          `SELECT ${bucketExpression(interval)} AS bucket,
                ${TOTALS_SELECT},
                count(*) FILTER (WHERE e.status = 'succeeded')::int AS success_count,
                count(*) FILTER (WHERE e.status = 'failed')::int AS failure_count,
                count(DISTINCT e.subject_user_id)::int AS active_user_count,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY e.legacy_latency_ms)::int AS latency_p50_ms,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY e.legacy_latency_ms)::int AS latency_p95_ms
           FROM usage_events e
          WHERE ${where}
          GROUP BY 1
          ORDER BY 1`,
          params
        );
        response['trend'] = trend.rows.map((row) => ({
          bucket: row.bucket,
          ...toTotals(row as unknown as TotalsRow, []),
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
        const rows = await pool.query(
          `SELECT e.${column} AS id, coalesce(${labelColumn}, e.${column}) AS label, ${TOTALS_SELECT}
           FROM usage_events e ${labelJoin}
          WHERE ${where} AND e.${column} IS NOT NULL
          GROUP BY e.${column}, coalesce(${labelColumn}, e.${column})
          ORDER BY total_tokens DESC
          LIMIT 100`,
          params
        );
        response[section.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = rows.rows.map(
          (row) => ({ id: row.id, label: row.label, ...toTotals(row as unknown as TotalsRow, []) })
        );
      };

      await breakdown(
        'by_user',
        'subject_user_id',
        'LEFT JOIN identity_users u ON u.id = e.subject_user_id',
        `u.display_name`
      );
      await breakdown(
        'by_model',
        'model_catalog_id',
        'LEFT JOIN models m ON m.id = e.model_catalog_id',
        `m.display_name`
      );
      await breakdown(
        'by_provider',
        'provider_id',
        'LEFT JOIN model_providers p ON p.id = e.provider_id',
        `p.name`
      );
      await breakdown('by_status', 'status', '', `e.status`);
      await breakdown('by_operation', 'legacy_operation', '', `e.legacy_operation`);
      await breakdown('by_agent', 'legacy_agent_id', '', `NULLIF(e.legacy_agent_name, '')`);
      await breakdown('by_instance', 'legacy_instance_id', '', `e.legacy_instance_id`);
      await breakdown('by_application', 'legacy_application_id', '', `e.legacy_application_id`);
      await breakdown('by_team', 'legacy_team_id', '', `e.legacy_team_id`);
      if (wanted.has('by_api_key')) {
        // The legacy usage ledger carries no API-key attribution column; an
        // honest empty beats a fabricated one.
        response['byApiKey'] = [];
      }

      const freshness = await pool.query<{ last: string | null }>(
        `SELECT max(e.created_at)::text AS last FROM usage_events e WHERE ${where}`,
        params
      );
      response['meta'] = {
        generatedAt: new Date().toISOString(),
        dataFreshnessSeconds: 0,
        sourceLagSeconds: 0,
        isRecalculating: false,
        hasMissingEvents: false,
        pendingDeliveryEvents: 0,
        failedDeliveryEvents: 0,
        ...(freshness.rows[0]?.last ? { lastSuccessfulEventAt: freshness.rows[0].last } : {}),
        healthStatus: 'healthy'
      };
      return reply.send(response);
    };

  app.get('/api/v1/usage/statistics', handler('tenant'));
  app.get('/api/self/v1/usage/statistics', handler('self'));
}
