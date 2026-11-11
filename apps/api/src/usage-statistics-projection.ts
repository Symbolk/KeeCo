import { decimalToPicos, formatPicos } from '@keeco/usage';
export interface TotalsRow {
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

export function toTotals(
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

export type CurrencyRow = TotalsRow & { currency: string | null };
export function currencyTotals(rows: CurrencyRow[]) {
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
