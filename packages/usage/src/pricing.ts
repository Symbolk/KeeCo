import type { TokenUsage } from './types.js';

/**
 * Exact price arithmetic. Prices arrive as strings or numbers in the catalog
 * pricing jsonb (`inputPer1k` / `outputPer1k`, currency units per 1k tokens).
 * They are parsed to nano-units (1e-9) as bigint; costs come out in
 * micro-units (1e-6). No float ever participates.
 */

const NANO = 1_000_000_000n;
const MICRO_PER_NANO_PER_1K = 1_000_000n; // tokens * nanos / 1e6 = micros (per-1k price)
const HALF = 500_000n;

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
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (!match) return null;
  const whole = BigInt(match[1]!);
  const frac = (match[2] ?? '').padEnd(9, '0').slice(0, 9);
  return whole * NANO + BigInt(frac === '' ? '0' : frac);
}

/** price(nanos per 1k) * tokens → currency micro-units, rounded half-up. */
function charge(nanos: bigint, tokens: number): bigint {
  return (nanos * BigInt(tokens) + HALF) / MICRO_PER_NANO_PER_1K;
}

/**
 * Cost of one call from the folded pricing jsonb (P03 foldPricing shape).
 * Only input/output token prices participate; cache/reasoning/image price
 * fields are preserved in the catalog but not settled here yet (recorded as
 * a documented gap, not silently zeroed — see verification P09). Returns null
 * when no usable price or currency exists: the call is still metered.
 */
export function computeCostMicros(
  pricing: Record<string, unknown> | null | undefined,
  usage: TokenUsage
): { currency: string; micros: bigint } | null {
  if (!pricing) return null;
  const input = parsePriceToNanos(pricing['inputPer1k']);
  const output = parsePriceToNanos(pricing['outputPer1k']);
  if (input === null && output === null) return null;
  const currency =
    typeof pricing['currency'] === 'string' && pricing['currency']
      ? pricing['currency']
      : typeof pricing['inputCurrency'] === 'string' && pricing['inputCurrency']
        ? pricing['inputCurrency']
        : null;
  if (!currency) return null;
  const micros =
    charge(input ?? 0n, usage.promptTokens) + charge(output ?? 0n, usage.completionTokens);
  return { currency, micros };
}

/** Format micro-units as a plain decimal string (e.g. 1234567n → "1.234567"). */
export function formatMicros(micros: bigint): string {
  const negative = micros < 0n;
  const abs = negative ? -micros : micros;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`;
}
