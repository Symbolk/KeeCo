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

/**
 * Records metered calls: resolves pricing, computes the exact micro-unit
 * cost and writes through the deduplicating store. Callers never supply
 * costs — the meter is the single place where pricing meets tokens.
 */
export class UsageMeter {
  constructor(
    private readonly store: UsageStore,
    private readonly pricing: UsagePricingResolver | null = null
  ) {}

  async record(
    input: Omit<UsageEventInput, 'costMicros' | 'currency'>
  ): Promise<{ outcome: 'recorded' | 'duplicate' }> {
    const pricing = this.pricing
      ? await this.pricing.pricingFor({
          tenantId: input.tenantId,
          modelCatalogId: input.modelCatalogId ?? null,
          modelId: input.modelId
        })
      : null;
    const cost = computeCostMicros(pricing, input.usage);
    return this.store.record({
      ...input,
      costMicros: cost?.micros ?? null,
      currency: cost?.currency ?? null
    });
  }
}
