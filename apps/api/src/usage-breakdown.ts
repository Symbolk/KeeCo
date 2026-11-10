import { decimalToPicos } from '@keeco/usage';

/** Display-only allocation: exact ledger amounts remain unchanged. */
export function allocateUsageCents<T extends { settled_cost: string }>(rows: T[]): number[] {
  const unit = 10_000_000_000n;
  const values = rows.map((row) => decimalToPicos(row.settled_cost));
  const floors = values.map((value) => value / unit);
  const target = (values.reduce((sum, value) => sum + value, 0n) + unit / 2n) / unit;
  const remainder = Number(target - floors.reduce((sum, value) => sum + value, 0n));
  const order = values
    .map((value, index) => ({ index, fraction: value % unit }))
    .sort((a, b) =>
      a.fraction === b.fraction ? a.index - b.index : a.fraction > b.fraction ? -1 : 1
    );
  for (const item of order.slice(0, remainder)) floors[item.index]! += 1n;
  return floors.map(Number);
}

/** Bucket keys are aggregation labels, not entity IDs. Keep missing attribution and overflow. */
export function completeUsageBreakdownSql(
  groupedSql: string,
  dimension: 'agent' | 'model'
): string {
  const fields = [
    'request_count',
    'prompt_tokens',
    'completion_tokens',
    'total_tokens',
    'cached_tokens',
    'implicit_cache_hit_tokens',
    'explicit_cache_read_tokens',
    'explicit_cache_create_tokens',
    'cost_decimal',
    'settled_cost',
    'unpriced_count',
    'missing_usage_count',
    'unconverted_count'
  ];
  const unknown = dimension === 'agent' ? '未归属智能体的调用' : '未记录模型';
  const other = dimension === 'agent' ? '其他智能体' : '其他模型';
  return `WITH grouped AS (${groupedSql}), ranked AS (
    SELECT *, row_number() OVER (ORDER BY total_tokens DESC, id NULLS FIRST) AS position FROM grouped
  ) SELECT CASE WHEN id IS NULL THEN 'usage:unattributed-${dimension}'
      WHEN position > 98 THEN 'usage:other-${dimension}' ELSE id END AS id,
    CASE WHEN id IS NULL THEN '${unknown}' WHEN position > 98 THEN '${other}' ELSE coalesce(label,id) END AS label,
    ${fields.map((field) => `sum(${field}::numeric)::${field === 'cost_decimal' || field === 'settled_cost' ? 'text' : 'float8'} AS ${field}`).join(',\n')}
    FROM ranked GROUP BY 1,2 ORDER BY total_tokens DESC,id`;
}
