import type { Pool } from 'pg';
import { TRACE_AGENT_ID_SQL } from '@keeco/traces';
import { ORIGINAL_COST } from './usage-statistics-sql.js';
import type { CostGovernanceStore, CostGroup } from '../cost-governance.js';
export class PgCostGovernanceStore implements CostGovernanceStore {
  constructor(private readonly pool: Pool) {}
  async read(tenantId: string, from: string, to: string, interval: 'hour' | 'day') {
    const groups = (
      await this.pool.query<CostGroup>(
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
    ), dimensions AS (
      SELECT facts.*,d.dimension,d.id AS group_id,d.label FROM facts CROSS JOIN LATERAL (VALUES
        ('summary',NULL::text,NULL::text),('trend',bucket,bucket),
        ('agent',agent,CASE WHEN agent IS NOT NULL THEN agent_label END),
        ('model',model,model_label)) AS d(dimension,id,label)
    ), logical AS (
      SELECT dimension,group_id AS id,coalesce(logical_request_id,request_id) AS logical_id,
        (array_agg(status ORDER BY attempt_index DESC NULLS LAST,created_at DESC))[1] AS status
      FROM dimensions GROUP BY dimension,group_id,coalesce(logical_request_id,request_id)
    ), request_counts AS (
      SELECT dimension,id,count(*) AS requests,count(*) FILTER (WHERE status='succeeded') AS success,
        count(*) FILTER (WHERE status='failed') AS failure FROM logical GROUP BY dimension,id
    ), by_currency AS (
      SELECT dimension,group_id AS id,max(label) AS label,unit,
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
      FROM dimensions GROUP BY dimension,group_id,unit
    ), amounts AS (SELECT dimension,id,max(label) AS label,sum(requests)::float8 AS attempts,
        sum(input)::float8 AS input,sum(output)::float8 AS output,sum(tokens)::float8 AS tokens,
        sum(implicit_read)::float8 AS "implicitRead",sum(explicit_read)::float8 AS "explicitRead",
        sum(cache_write)::float8 AS "cacheWrite",sum(missing_tokens)::float8 AS "missingTokens",
        sum(missing_cost)::float8 AS "missingCost",sum(missing_rate)::float8 AS "missingRate",
        coalesce(jsonb_agg(unit ORDER BY unit) FILTER (WHERE missing_rate>0),'[]'::jsonb) AS "missingRateCurrencies",
        sum(direct_billing)::float8 AS "directBilling",
        coalesce(jsonb_agg(jsonb_build_object('currency',unit,'amount',known_amount::text) ORDER BY unit)
          FILTER (WHERE unit IS NOT NULL AND known_amount IS NOT NULL),'[]'::jsonb) AS costs
      FROM by_currency GROUP BY dimension,id)
      SELECT amounts.*,r.requests::float8 AS requests,r.success::float8 AS success,r.failure::float8 AS failure
      FROM amounts JOIN request_counts r ON r.dimension=amounts.dimension AND r.id IS NOT DISTINCT FROM amounts.id
      ORDER BY amounts.dimension,r.requests DESC,amounts.id`,
        [tenantId, from, to, interval === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD']
      )
    ).rows;
    const quota = (
      await this.pool.query('SELECT billing_cycle_day FROM tenant_quotas WHERE tenant_id=$1', [
        tenantId
      ])
    ).rows[0];
    return { groups, cycleDay: quota?.billing_cycle_day ?? null };
  }
}
