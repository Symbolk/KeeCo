/**
 * Fixed-density estimate for automatic context-pressure planning. UTF-8 bytes
 * retain a higher weight for non-ASCII text; four bytes is an approximation,
 * not a tokenizer identity, token bound, billing value or admission decision.
 * Dispatch capacity checks and provider-overflow recovery remain authoritative.
 */
export function estimateSerializedTextTokens(value: unknown): number {
  return Math.ceil(Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8') / 4);
}
