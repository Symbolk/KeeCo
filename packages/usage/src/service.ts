import { computeCostMicros } from './pricing.js';
import type { UsageStore } from './port.js';
import type { UsageEventInput } from './types.js';

/**
 * Where the pricing jsonb for a call comes from — typically the model
 * catalog row (P03). Returns null when the model has no pricing on record;
 * the event is still metered with a null cost, never dropped.
 */
export interface UsagePricingResolver {
  pricingFor(context: {
    tenantId: string;
    modelCatalogId: string | null;
    modelId: string;
  }): Promise<Record<string, unknown> | null>;
}

/** What UsageMeter.record settled: the ledger outcome plus the computed cost. */
export interface UsageRecordOutcome {
  outcome: 'recorded' | 'duplicate';
  /** Micro-units of `currency` this call was billed; null = no pricing on record. */
  costMicros: number | null;
  currency: string | null;
}

/**
 * The structural recording surface consumers need (P12/B04): any object with
 * UsageMeter's record(). A UsageMeter instance satisfies it, and spend-cap
 * wrappers around one are plain objects — no nominal subclassing.
 */
export interface UsageRecorder {
  record(input: Omit<UsageEventInput, 'costMicros' | 'currency'>): Promise<UsageRecordOutcome>;
}

/**
 * bigint micros → the outcome's number, only when the value fits a safe
 * integer (a cost past 2^53 micros is unrepresentable; it stays billed in
 * the ledger's bigint column but is reported as null rather than rounded).
 */
const microsAsNumber = (micros: bigint): number | null =>
  micros >= 0n && micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;

/**
 * Records metered calls: resolves pricing, computes the exact micro-unit
 * cost and writes through the deduplicating store. Callers never supply
 * costs — the meter is the single place where pricing meets tokens.
 */
export class UsageMeter implements UsageRecorder {
  constructor(
    private readonly store: UsageStore,
    private readonly pricing: UsagePricingResolver | null = null
  ) {}

  async record(
    input: Omit<UsageEventInput, 'costMicros' | 'currency'>
  ): Promise<UsageRecordOutcome> {
    const pricing = this.pricing
      ? await this.pricing.pricingFor({
          tenantId: input.tenantId,
          modelCatalogId: input.modelCatalogId ?? null,
          modelId: input.modelId
        })
      : null;
    // An absent provider usage report is not evidence of a free operation.
    const cost =
      input.errorCode === 'usage_unavailable' ? null : computeCostMicros(pricing, input.usage);
    const settled = await this.store.record({
      ...input,
      costMicros: cost?.micros ?? null,
      currency: cost?.currency ?? null
    });
    return {
      outcome: settled.outcome,
      costMicros: cost ? microsAsNumber(cost.micros) : null,
      currency: cost?.currency ?? null
    };
  }
}
