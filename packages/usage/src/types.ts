/**
 * @keeco/usage — durable model-usage metering (P09 batch 1). One
 * idempotent event per model request: redelivery never bills twice, and a
 * failed/cancelled call that consumed tokens never bills zero. Costs are
 * exact integer micro-units computed with bigint arithmetic — never floats.
 */

export type UsageStatus = 'succeeded' | 'failed' | 'cancelled' | 'truncated' | 'refused';

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
  readonly implicitCacheHitTokens?: number;
  readonly explicitCacheReadTokens?: number;
  readonly reasoningTokens?: number;
  readonly outputImageTokens?: number;
}

export interface UsageEventInput {
  /** Authoritative person and source; PostgreSQL verifies these against the sealed reservation. */
  readonly accountId?: string | null;
  readonly fundingSource?: import('./account-budget.js').FundingSource | null;
  readonly billingMode?: 'platform' | 'provider-direct' | 'legacy';
  readonly id: string;
  readonly tenantId: string;
  /** Idempotency identity of the model request (e.g. `<runId>:<callId>`). */
  readonly requestId: string;
  /** Host-generated logical request; requestId remains the unique billable attempt. */
  readonly logicalRequestId?: string | null;
  readonly attemptIndex?: number | null;
  readonly subjectUserId?: string | null;
  readonly modelCatalogId?: string | null;
  readonly modelId: string;
  readonly routeId?: string | null;
  readonly providerId?: string | null;
  readonly protocol: string;
  readonly status: UsageStatus;
  readonly errorCode?: string | null;
  readonly usage: TokenUsage;
  readonly measurements?: readonly import('@keeco/contracts/model-usage').ModelUnitUsage[];
  /** Micro-units (1e-6) of `currency`; null = no pricing on record. */
  readonly costMicros?: bigint | null;
  /** Authoritative decimal currency units (up to 12 places); never a JS number. */
  readonly costDecimal?: string | null;
  readonly currency?: string | null;
}

export interface UsageEventRecord extends UsageEventInput {
  readonly subjectUserId: string | null;
  readonly modelCatalogId: string | null;
  readonly routeId: string | null;
  readonly providerId: string | null;
  readonly errorCode: string | null;
  readonly costMicros: bigint | null;
  readonly currency: string | null;
  readonly createdAt: string;
}

export interface UsageRange {
  /** ISO timestamps; both inclusive-exclusive [from, to). */
  readonly from?: string;
  readonly to?: string;
}

export interface CurrencyTotal {
  readonly currency: string;
  /** Micro-units as a decimal string (bigint-safe across the wire). */
  readonly micros: string;
}

export interface UsageTotals {
  readonly requests: number;
  readonly byStatus: Record<UsageStatus, number>;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly costByCurrency: CurrencyTotal[];
  /** Requests with no pricing on record — metered but not billable. */
  readonly unpricedRequests: number;
}
