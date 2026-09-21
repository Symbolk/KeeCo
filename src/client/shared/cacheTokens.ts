/** Segmented cache token buckets used by usage insight / charts / traces. */

export type CacheTokenBuckets = {
  cachedTokens: number;
  implicitCacheHitTokens: number;
  explicitCacheReadTokens: number;
  explicitCacheCreateTokens: number;
};

export const EMPTY_CACHE_TOKEN_BUCKETS: CacheTokenBuckets = {
  cachedTokens: 0,
  implicitCacheHitTokens: 0,
  explicitCacheReadTokens: 0,
  explicitCacheCreateTokens: 0
};

type CacheTokenBucketSource = Partial<CacheTokenBuckets> & {
  explicitCacheCreate5mTokens?: number;
  explicitCacheCreate1hTokens?: number;
};

/** Resolve segmented cache buckets; cached_tokens is only a sum mirror. */
export function resolveCacheTokenBuckets(input?: CacheTokenBucketSource | null): CacheTokenBuckets {
  const implicit = Number(input?.implicitCacheHitTokens ?? 0) || 0;
  const explicitRead = Number(input?.explicitCacheReadTokens ?? 0) || 0;
  let explicitCreate = Number(input?.explicitCacheCreateTokens ?? 0) || 0;
  if (explicitCreate === 0) {
    explicitCreate =
      (Number(input?.explicitCacheCreate5mTokens ?? 0) || 0) +
      (Number(input?.explicitCacheCreate1hTokens ?? 0) || 0);
  }
  const segmented = implicit + explicitRead + explicitCreate;
  const cached = Number(input?.cachedTokens ?? 0) || 0;
  return {
    cachedTokens: cached > 0 ? cached : segmented,
    implicitCacheHitTokens: implicit,
    explicitCacheReadTokens: explicitRead,
    explicitCacheCreateTokens: explicitCreate
  };
}

export function sumCacheTokenBuckets(
  a: Partial<CacheTokenBuckets> | null | undefined,
  b: Partial<CacheTokenBuckets> | null | undefined
): CacheTokenBuckets {
  const left = resolveCacheTokenBuckets(a);
  const right = resolveCacheTokenBuckets(b);
  return {
    cachedTokens: left.cachedTokens + right.cachedTokens,
    implicitCacheHitTokens: left.implicitCacheHitTokens + right.implicitCacheHitTokens,
    explicitCacheReadTokens: left.explicitCacheReadTokens + right.explicitCacheReadTokens,
    explicitCacheCreateTokens: left.explicitCacheCreateTokens + right.explicitCacheCreateTokens
  };
}

export const CACHE_TOKEN_SERIES = [
  {
    key: 'implicitCacheHitTokens' as const,
    label: '隐式缓存命中',
    color: '#36cfc9'
  },
  {
    key: 'explicitCacheReadTokens' as const,
    label: '显式缓存读取',
    color: '#13c2c2'
  },
  {
    key: 'explicitCacheCreateTokens' as const,
    label: '显式缓存创建',
    color: '#08979c'
  }
] as const;

export function formatCacheTokenCaption(
  buckets: Partial<CacheTokenBuckets> | null | undefined,
  formatTokens: (value: number) => string
): string {
  const resolved = resolveCacheTokenBuckets(buckets);
  return CACHE_TOKEN_SERIES.filter((series) => resolved[series.key] > 0)
    .map((series) => `${series.label} ${formatTokens(resolved[series.key])}`)
    .join(' / ');
}
