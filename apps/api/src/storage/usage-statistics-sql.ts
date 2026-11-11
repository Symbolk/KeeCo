export function bucketExpression(interval: string): string {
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

export const UNPRICED = `(${ORIGINAL_COST} IS NULL OR nullif(trim(e.currency),'') IS NULL)`;
export const MISSING_USAGE = "(e.error_code='usage_unavailable' OR e.legacy_has_usage IS FALSE)";
export const TOTALS_SELECT = `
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
