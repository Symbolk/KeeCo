/** Read-only compatibility projection for clients predating models.pricing.
 * Settlement continues to use the original decimal values in pricing.
 */
const rateFields = [
  ['inputPer1k', 'inputPricePer1k', 'inputPriceCentsPer1k'],
  ['outputPer1k', 'outputPricePer1k', 'outputPriceCentsPer1k'],
  ['implicitCacheHitPer1k', 'implicitCacheHitPricePer1k', 'implicitCacheHitPriceCentsPer1k'],
  ['explicitCacheReadPer1k', 'explicitCacheReadPricePer1k', 'explicitCacheReadPriceCentsPer1k'],
  ['cacheCreationPer1k', 'cacheCreationPricePer1k', 'explicitCacheCreate5mPriceCentsPer1k'],
  ['reasoningOutputPer1k', 'reasoningOutputPricePer1k', null],
  ['imageOutputPer1k', 'imageOutputPricePer1k', null]
] as const;

function priceNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export function modelPricingView(pricing: Record<string, unknown> | null): Record<string, unknown> {
  if (!pricing) return {};
  const view: Record<string, unknown> = {};
  for (const [source, target, minorTarget] of rateFields) {
    const value = priceNumber(pricing[source]);
    if (value === undefined) continue;
    view[target] = value;
    if (minorTarget) view[minorTarget] = value * 100;
  }
  for (const [source, target] of [
    ['currency', 'priceCurrency'],
    ['inputCurrency', 'inputPriceCurrency'],
    ['outputCurrency', 'outputPriceCurrency'],
    ['cacheCurrency', 'cachePriceCurrency']
  ] as const) {
    const currency = pricing[source] ?? pricing['currency'];
    if (typeof currency === 'string' && currency) view[target] = currency;
  }
  // The legacy importer retains this one field in minor units.
  const cacheMinor = priceNumber(pricing['cachePer1k']);
  if (cacheMinor !== undefined) view['cachePriceCentsPer1k'] = cacheMinor;
  if (pricing['inferencePricing'] && typeof pricing['inferencePricing'] === 'object') {
    view['inferencePricing'] = pricing['inferencePricing'];
  }
  if (Array.isArray(pricing['priceTiers'])) view['priceTiers'] = pricing['priceTiers'];
  return view;
}
