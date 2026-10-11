import type { TokenUsage } from './types.js';
import { decimalToPicos, picosToMicros } from './money.js';

/**
 * Exact price arithmetic. Prices arrive as strings or numbers in the catalog
 * pricing jsonb (`inputPer1k` / `outputPer1k`, currency units per 1k tokens).
 * They are parsed to nano-units (1e-9) as bigint; costs come out in
 * micro-units (1e-6). No float ever participates.
 */

const NANO = 1_000_000_000n;

/**
 * Parse a price (string or number) into nano-units. Returns null for absent
 * or malformed values — a price that cannot be parsed must not silently
 * become zero. Numbers are stringified first, so binary float representation
 * error never enters (the catalog writes decimal literals).
 */
export function parsePriceToNanos(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  const text =
    typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^([0-9]+)(?:\.([0-9]{1,9}))?$/.exec(text);
  if (!match) return null;
  const whole = BigInt(match[1]!);
  const frac = (match[2] ?? '').padEnd(9, '0').slice(0, 9);
  return whole * NANO + BigInt(frac === '' ? '0' : frac);
}

export function parsePriceToPicos(value: unknown): bigint | null {
  if (value == null) return null;
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new Error('Invalid price for settlement');
  const price = decimalToPicos(String(value).trim());
  if (price < 0n) throw new Error('Invalid price for settlement');
  return price;
}

/**
 * Cost of one call from the folded pricing jsonb (P03 foldPricing shape).
 * Mirrors legacy cache, creation, reasoning and image settlement. Returns null
 * when no usable price or currency exists: the call is still metered.
 */
export function computeCostMicros(
  pricing: Record<string, unknown> | null | undefined,
  usage: TokenUsage
): { currency: string; micros: bigint } | null {
  const cost = computeCostPicos(pricing, usage);
  return cost ? { currency: cost.currency, micros: picosToMicros(cost.picos) } : null;
}

/** Twelve-place prices, rounded once after summing all token classes. */
export function computeCostPicos(
  pricing: Record<string, unknown> | null | undefined,
  usage: TokenUsage,
  context: { protocol?: string; providerKey?: string } = {}
): { currency: string; picos: bigint } | null {
  if (!pricing) return null;
  const input = parsePriceToPicos(pricing['inputPer1k']);
  const output = parsePriceToPicos(pricing['outputPer1k']);
  if (input === null && output === null) return null;
  const currency =
    typeof pricing['currency'] === 'string' && pricing['currency']
      ? pricing['currency']
      : typeof pricing['inputCurrency'] === 'string' && pricing['inputCurrency']
        ? pricing['inputCurrency']
        : null;
  if (!currency) return null;
  if (
    ['inputCurrency', 'outputCurrency', 'cacheCurrency'].some(
      (field) =>
        typeof pricing[field] === 'string' && pricing[field] !== '' && pricing[field] !== currency
    )
  )
    throw new Error('Mixed currencies require explicit model pricing conversion');
  const optionalCounts = [
    usage.cacheReadTokens,
    usage.cacheWriteTokens,
    usage.implicitCacheHitTokens,
    usage.explicitCacheReadTokens,
    usage.reasoningTokens,
    usage.outputImageTokens
  ];
  if (
    ![
      usage.promptTokens,
      usage.completionTokens,
      usage.totalTokens,
      ...optionalCounts.filter((n) => n !== undefined)
    ].every((n) => Number.isSafeInteger(n) && n! >= 0)
  ) {
    throw new Error('Invalid token counts for settlement');
  }
  const price = (field: string, fallback = 0n): bigint => {
    const raw = pricing[field];
    if (raw == null) return fallback;
    const parsed = parsePriceToPicos(raw);
    if (parsed === null) throw new Error('Invalid price for settlement');
    return parsed === 0n ? fallback : parsed;
  };
  const inputRate = input ?? 0n;
  const implicitRate = price('implicitCacheHitPer1k', inputRate);
  const explicitRate = price('explicitCacheReadPer1k', implicitRate);
  const creationRate = price('cacheCreationPer1k', inputRate);
  const genericRead = usage.cacheReadTokens ?? 0;
  let implicit = BigInt(
    usage.implicitCacheHitTokens ?? (context.protocol?.startsWith('anthropic.') ? 0 : genericRead)
  );
  let explicit = BigInt(
    usage.explicitCacheReadTokens ?? (context.protocol?.startsWith('anthropic.') ? genericRead : 0)
  );
  const creation = BigInt(usage.cacheWriteTokens ?? 0);
  const prompt = BigInt(usage.promptTokens);
  if (creation === 0n && implicit + explicit > prompt) {
    explicit = (explicit * prompt) / (implicit + explicit);
    implicit = prompt - explicit;
  }
  const uncached =
    prompt > implicit + explicit + creation ? prompt - implicit - explicit - creation : 0n;
  const reasoningRate = price('reasoningOutputPer1k');
  const outputRate =
    context.providerKey?.startsWith('bailian') &&
    (usage.reasoningTokens ?? 0) > 0 &&
    reasoningRate > 0n
      ? reasoningRate
      : (output ?? 0n);
  const picos =
    inputRate * uncached +
    implicitRate * implicit +
    explicitRate * explicit +
    creationRate * creation +
    outputRate * BigInt(usage.completionTokens) +
    price('imageOutputPer1k') * BigInt(usage.outputImageTokens ?? 0);
  return { currency, picos: (picos + 500n) / 1000n };
}

/** Format micro-units as a plain decimal string (e.g. 1234567n → "1.234567"). */
export function formatMicros(micros: bigint): string {
  const negative = micros < 0n;
  const abs = negative ? -micros : micros;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`;
}
