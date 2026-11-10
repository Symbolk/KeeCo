import type { Pool } from 'pg';
import { TRACE_AGENT_ID_SQL } from '@keeco/traces';
import { billingPeriod, MonthlyBudgetError } from '@keeco/usage';
import { ORIGINAL_COST } from './usage-statistics.js';

type Dimension = 'summary' | 'trend' | 'agent' | 'model';

interface CostGroup {
  dimension: Dimension;
  id: string | null;
  label: string | null;
  requests: number;
  success: number;
  failure: number;
  input: number | null;
  output: number | null;
  tokens: number | null;
  implicitRead: number | null;
  explicitRead: number | null;
  cacheWrite: number | null;
  missingTokens: number;
  missingCost: number;
  missingRate: number;
  missingRateCurrencies: string[];
  directBilling: number;
  costs: { currency: string; amount: string }[];
}

/** Raw currency amounts remain independent even when a historical FX rate is missing. */
export async function tenantCostGovernance(
  pool: Pool,
  tenantId: string,
  query: Record<string, unknown>
) {
  if (query.tenantId !== tenantId) throw new MonthlyBudgetError('cost_scope_mismatch', 403);
  const from = typeof query.from === 'string' ? Date.parse(query.from) : NaN;
  const to = typeof query.to === 'string' ? Date.parse(query.to) : NaN;
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    to <= from ||
    to - from > 366 * 86400000 ||
    (query.interval !== 'hour' && query.interval !== 'day')
  ) {
    throw new MonthlyBudgetError('invalid_cost_range', 400);
  }
  const result = await pool.query<CostGroup>(
    `WITH facts AS (
      SELECT e.*, coalesce(nullif(e.legacy_agent_id,''),nullif(${TRACE_AGENT_ID_SQL},'')) AS agent,
        coalesce(nullif(e.legacy_agent_name,''),nullif(t.agent_name,'')) AS agent_label,
        coalesce(nullif(e.model_catalog_id,''),nullif(e.model_id,'')) AS model,
        coalesce(nullif(m.name #>> '{}',''),nullif(e.legacy_model_name,''),e.model_id) AS model_label,
        to_char(e.created_at AT TIME ZONE 'Asia/Shanghai', $4) AS bucket,
        e.error_code IS DISTINCT FROM 'usage_unavailable' AND e.legacy_has_usage IS DISTINCT FROM false AS has_tokens,
        upper(nullif(trim(e.currency),'')) AS unit, ${ORIGINAL_COST} AS amount, fx.rate AS fx_rate
      FROM usage_events e LEFT JOIN models m ON m.id=e.model_catalog_id AND m.tenant_id=e.tenant_id
      LEFT JOIN request_traces t ON t.tenant_id=e.tenant_id AND t.request_id=e.request_id
      LEFT JOIN LATERAL (SELECT rate FROM billing_currency_rates r
        WHERE r.base_currency=upper(nullif(trim(e.currency),'')) AND r.quote_currency='CNY'
        ORDER BY CASE WHEN r.rate_date<=(e.created_at AT TIME ZONE 'Asia/Shanghai')::date THEN 0 ELSE 1 END,
          CASE WHEN r.rate_date<=(e.created_at AT TIME ZONE 'Asia/Shanghai')::date THEN r.rate_date END DESC NULLS LAST,
          r.rate_date ASC LIMIT 1) fx ON true
      WHERE e.tenant_id=$1 AND e.created_at >= $2 AND e.created_at < $3
        AND NOT coalesce(e.legacy_quota_exempt,false)
    ), by_currency AS (
      SELECT d.dimension,d.id,max(d.label) AS label,unit,
        count(*) AS requests, count(*) FILTER (WHERE status='succeeded') AS success,
        count(*) FILTER (WHERE status='failed') AS failure,
        sum(prompt_tokens) FILTER (WHERE has_tokens) AS input,
        sum(completion_tokens) FILTER (WHERE has_tokens) AS output,
        sum(total_tokens) FILTER (WHERE has_tokens) AS tokens,
        sum(coalesce((usage_detail->>'implicitCacheHitTokens')::bigint,
          CASE WHEN protocol NOT LIKE 'anthropic.%' THEN (usage_detail->>'cacheReadTokens')::bigint END,
          legacy_implicit_cache_hit_tokens)) FILTER (WHERE has_tokens) AS implicit_read,
        sum(coalesce((usage_detail->>'explicitCacheReadTokens')::bigint,
          CASE WHEN protocol LIKE 'anthropic.%' THEN (usage_detail->>'cacheReadTokens')::bigint END,
          legacy_explicit_cache_read_tokens)) FILTER (WHERE has_tokens) AS explicit_read,
        sum(coalesce((usage_detail->>'cacheWriteTokens')::bigint,
          CASE WHEN legacy_explicit_cache_create_5m_tokens IS NOT NULL OR legacy_explicit_cache_create_1h_tokens IS NOT NULL
            THEN coalesce(legacy_explicit_cache_create_5m_tokens,0)+coalesce(legacy_explicit_cache_create_1h_tokens,0) END))
          FILTER (WHERE has_tokens) AS cache_write,
        count(*) FILTER (WHERE NOT has_tokens) AS missing_tokens,
        count(*) FILTER (WHERE billing_mode<>'provider-direct' AND (amount IS NULL OR unit IS NULL)) AS missing_cost,
        count(*) FILTER (WHERE billing_mode<>'provider-direct' AND amount IS NOT NULL AND unit IS NOT NULL
          AND unit<>'CNY' AND fx_rate IS NULL) AS missing_rate,
        count(*) FILTER (WHERE billing_mode='provider-direct') AS direct_billing,
        sum(amount) FILTER (WHERE billing_mode<>'provider-direct') AS known_amount
      FROM facts CROSS JOIN LATERAL (VALUES
        ('summary',NULL::text,NULL::text),('trend',bucket,bucket),
        ('agent',agent,CASE WHEN agent IS NOT NULL THEN agent_label END),
        ('model',model,model_label)) AS d(dimension,id,label)
      GROUP BY d.dimension,d.id,unit
    ) SELECT dimension,id,max(label) AS label,sum(requests)::float8 AS requests,
        sum(success)::float8 AS success,sum(failure)::float8 AS failure,
        sum(input)::float8 AS input,sum(output)::float8 AS output,sum(tokens)::float8 AS tokens,
        sum(implicit_read)::float8 AS "implicitRead",sum(explicit_read)::float8 AS "explicitRead",
        sum(cache_write)::float8 AS "cacheWrite",sum(missing_tokens)::float8 AS "missingTokens",
        sum(missing_cost)::float8 AS "missingCost",sum(missing_rate)::float8 AS "missingRate",
        coalesce(jsonb_agg(unit ORDER BY unit) FILTER (WHERE missing_rate>0),'[]'::jsonb) AS "missingRateCurrencies",
        sum(direct_billing)::float8 AS "directBilling",
        coalesce(jsonb_agg(jsonb_build_object('currency',unit,'amount',known_amount::text) ORDER BY unit)
          FILTER (WHERE unit IS NOT NULL AND known_amount IS NOT NULL),'[]'::jsonb) AS costs
      FROM by_currency GROUP BY dimension,id ORDER BY dimension, requests DESC,id`,
    [
      tenantId,
      new Date(from).toISOString(),
      new Date(to).toISOString(),
      query.interval === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD'
    ]
  );
  const quota = await pool.query<{ billing_cycle_day: number }>(
    'SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1',
    [tenantId]
  );
  return {
    billingPeriod: quota.rows[0]
      ? billingPeriod(new Date(), quota.rows[0].billing_cycle_day)
      : null,
    tenantId,
    generatedAt: new Date().toISOString(),
    summary: result.rows.find((row) => row.dimension === 'summary') ?? null,
    trend: result.rows
      .filter((row) => row.dimension === 'trend')
      .sort((a, b) => a.id!.localeCompare(b.id!)),
    byAgent: result.rows.filter((row) => row.dimension === 'agent'),
    byModel: result.rows.filter((row) => row.dimension === 'model'),
    // The ledger has no API key identity. Never infer it from the client or credential fields.
    apiKeyAttribution: 'unavailable'
  };
}
