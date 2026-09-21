import type { ModelProtocol } from './types.js';

/**
 * Transform version baked into plan digests. Changing derivation or folding
 * invalidates previously reviewed plans.
 */
export const LEGACY_IMPORT_TRANSFORM_VERSION = 'm01b-catalog-v2';

/**
 * Legacy language-protocol registry order used by the existing importer
 * (capability-key presence, first match wins). This is NOT
 * PrimaryNativeRouteProtocol over a route graph; do not "fix" it to green
 * tests. Unknown / non-language-only capability maps fall back to openai.chat.
 */
const LEGACY_PROTOCOL_ORDER: readonly ModelProtocol[] = [
  'openai.chat',
  'openai.responses',
  'anthropic.messages',
  'gemini.generate_content',
  'ark.chat'
];

/** First capability key in legacy registry order; openai.chat when unusable. */
export function deriveRouteProtocol(capabilities: unknown): ModelProtocol {
  if (capabilities === null || capabilities === undefined) return 'openai.chat';
  if (typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    return 'openai.chat';
  }
  const keys = new Set(Object.keys(capabilities as Record<string, unknown>));
  for (const protocol of LEGACY_PROTOCOL_ORDER) {
    if (keys.has(protocol)) return protocol;
  }
  return 'openai.chat';
}

/** Raw legacy model row (public.models) as far as pricing is concerned. */
export interface LegacyPricingColumns {
  readonly priceCurrency: string | null;
  readonly inputPriceCurrency: string | null;
  readonly outputPriceCurrency: string | null;
  readonly cachePriceCurrency: string | null;
  readonly inferencePricing: Record<string, unknown> | null;
  readonly inputPricePer1k: string | number | null;
  readonly outputPricePer1k: string | number | null;
  readonly cachePriceCentsPer1k: string | number | null;
  readonly implicitCacheHitPricePer1k: string | number | null;
  readonly explicitCacheReadPricePer1k: string | number | null;
  readonly cacheCreationPricePer1k: string | number | null;
  readonly reasoningOutputPricePer1k: string | number | null;
  readonly imageOutputPricePer1k: string | number | null;
}

/**
 * Fold the legacy per-column price fields into the single `pricing` jsonb the
 * target schema stores. Null when the row carries no pricing at all. Numeric
 * literals keep their input type so existing fold unit tests stay stable;
 * the import path stringifies decimals separately to survive PG numeric.
 */
export function foldPricing(row: LegacyPricingColumns): Record<string, unknown> | null {
  const hasAny =
    row.priceCurrency !== null ||
    row.inputPricePer1k !== null ||
    row.outputPricePer1k !== null ||
    row.cachePriceCentsPer1k !== null ||
    row.implicitCacheHitPricePer1k !== null ||
    row.explicitCacheReadPricePer1k !== null ||
    row.cacheCreationPricePer1k !== null ||
    row.reasoningOutputPricePer1k !== null ||
    row.imageOutputPricePer1k !== null ||
    (row.inferencePricing !== null && Object.keys(row.inferencePricing).length > 0);
  if (!hasAny) return null;
  const pricing: Record<string, unknown> = {};
  const put = (key: string, value: string | number | null): void => {
    if (value !== null) pricing[key] = value;
  };
  put('currency', row.priceCurrency);
  put('inputPer1k', row.inputPricePer1k);
  put('outputPer1k', row.outputPricePer1k);
  put('cachePer1k', row.cachePriceCentsPer1k);
  put('implicitCacheHitPer1k', row.implicitCacheHitPricePer1k);
  put('explicitCacheReadPer1k', row.explicitCacheReadPricePer1k);
  put('cacheCreationPer1k', row.cacheCreationPricePer1k);
  put('reasoningOutputPer1k', row.reasoningOutputPricePer1k);
  put('imageOutputPer1k', row.imageOutputPricePer1k);
  put('inputCurrency', row.inputPriceCurrency);
  put('outputCurrency', row.outputPriceCurrency);
  put('cacheCurrency', row.cachePriceCurrency);
  if (row.inferencePricing !== null && Object.keys(row.inferencePricing).length > 0) {
    pricing['inferencePricing'] = row.inferencePricing;
  }
  return pricing;
}

/**
 * Source columns that exist on the final legacy tables but have no target
 * counterpart. Reported on every plan; never silently dropped as "full field
 * coverage".
 */
export const UNMAPPED_SOURCE_FIELDS = [
  'models.parameter_policy',
  'models.model_spec_id',
  'model_routes.parameter_policy'
] as const;
