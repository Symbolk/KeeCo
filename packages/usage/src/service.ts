import {
  computeCostPicos,
  computeUnitCostPicos,
  parsePriceToPicos,
  resolvePricingAt
} from './pricing.js';
import { formatPicos, picosToMicros } from './money.js';
import { MonthlyBudgetError, type MonthlyBudgetService } from './monthly-budget.js';
import type { UsageStore } from './port.js';
import type { UsageEventInput } from './types.js';
import type {
  MonthlyReconciliationStore,
  ReconciliationContext,
  RecoveryReceipt
} from './reconciliation.js';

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
    providerId?: string | null;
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
  record(
    input: Omit<UsageEventInput, 'costMicros' | 'costDecimal' | 'currency'>
  ): Promise<UsageRecordOutcome>;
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
    private readonly pricing: UsagePricingResolver | null = null,
    private readonly monthly:
      | (Pick<MonthlyBudgetService, 'isManaged' | 'reserve' | 'pricingForReceipt'> &
          Partial<Pick<MonthlyBudgetService, 'extend'>>)
      | null = null,
    private readonly now: () => Date = () => new Date(),
    readonly reconciliation: MonthlyReconciliationStore | null = null
  ) {}

  /** Personal-provider traffic is metered but never priced or platform-billed. */
  async recordUnbilled(
    input: Omit<UsageEventInput, 'costMicros' | 'costDecimal' | 'currency'>
  ): Promise<UsageRecordOutcome> {
    const result = await this.store.record({
      ...input,
      billingMode: 'provider-direct',
      costMicros: null,
      costDecimal: null,
      currency: null
    });
    return { outcome: result.outcome, costMicros: null, currency: null };
  }

  /** Authorize the estimated legacy monthly charge before any upstream send. */
  async reserve(input: {
    reconciliation?: ReconciliationContext;
    accountId?: string;
    tenantId: string;
    subjectUserId: string | null;
    requestId: string;
    modelCatalogId: string | null;
    pricing: Record<string, unknown> | null;
    estimatedTokens: number | null;
    protocol?: string;
    estimatedMeasurements?: readonly import('@keeco/contracts/model-usage').ModelUnitUsage[];
  }): Promise<boolean> {
    const pricing = resolvePricingAt(input.pricing, this.now());
    if (!this.monthly || !(await this.monthly.isManaged(input.tenantId))) {
      if (input.pricing?.timeOfDayPricing !== undefined)
        throw new MonthlyBudgetError('billing_price_snapshot_required', 503);
      return false;
    }
    if (!input.subjectUserId) throw new MonthlyBudgetError('billing_subject_unavailable', 403);
    if (input.estimatedMeasurements) {
      const price = computeUnitCostPicos(pricing, input.estimatedMeasurements, input.protocol);
      if (!price) throw new MonthlyBudgetError('billing_media_price_unavailable', 503);
      await this.monthly.reserve({
        ...(input.accountId ? { accountId: input.accountId } : {}),
        tenantId: input.tenantId,
        userId: input.subjectUserId,
        requestId: input.requestId,
        currency: price.currency,
        estimatedTokens: 0n,
        estimatedCost: formatPicos(price.picos),
        pricingSnapshot: pricing!,
        ...(input.modelCatalogId ? { modelCatalogId: input.modelCatalogId } : {}),
        ...(input.reconciliation ? { reconciliation: input.reconciliation } : {})
      });
      return true;
    }
    if (input.estimatedTokens === null)
      throw new MonthlyBudgetError('billing_media_price_unavailable', 503);
    if (!Number.isSafeInteger(input.estimatedTokens) || input.estimatedTokens < 0)
      throw new MonthlyBudgetError('invalid_billing_estimate', 400);
    const price = computeCostPicos(pricing, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0
    });
    if (!price) throw new MonthlyBudgetError('billing_price_unavailable', 503);
    const inputRate = parsePriceToPicos(pricing?.inputPer1k) ?? 0n;
    const outputRate = parsePriceToPicos(pricing?.outputPer1k) ?? 0n;
    await this.monthly.reserve({
      ...(input.accountId ? { accountId: input.accountId } : {}),
      tenantId: input.tenantId,
      userId: input.subjectUserId,
      requestId: input.requestId,
      currency: price.currency,
      estimatedTokens: BigInt(input.estimatedTokens),
      estimatedCost: formatPicos(
        ((inputRate > outputRate ? inputRate : outputRate) * BigInt(input.estimatedTokens) + 500n) /
          1000n
      ),
      pricingSnapshot: pricing!,
      ...(input.modelCatalogId ? { modelCatalogId: input.modelCatalogId } : {}),
      ...(input.reconciliation ? { reconciliation: input.reconciliation } : {})
    });
    return true;
  }

  async saveRecoveryReceipt(input: RecoveryReceipt): Promise<void> {
    await this.reconciliation?.saveReceipt(input);
  }

  async isMonthlyManaged(tenantId: string): Promise<boolean> {
    return this.monthly ? this.monthly.isManaged(tenantId) : false;
  }

  /** Grow an admitted media stream using its persisted price snapshot. */
  async extendUnitReservation(input: {
    tenantId: string;
    requestId: string;
    modelCatalogId: string;
    protocol: string;
    measurements: readonly import('@keeco/contracts/model-usage').ModelUnitUsage[];
  }): Promise<void> {
    if (!this.monthly?.extend) throw new MonthlyBudgetError('billing_reservation_unavailable', 503);
    const pricing = await this.monthly.pricingForReceipt(
      input.tenantId,
      input.requestId,
      input.modelCatalogId
    );
    const cost = computeUnitCostPicos(pricing, input.measurements, input.protocol);
    if (!cost) throw new MonthlyBudgetError('billing_media_price_unavailable', 503);
    await this.monthly.extend({
      tenantId: input.tenantId,
      requestId: input.requestId,
      modelCatalogId: input.modelCatalogId,
      currency: cost.currency,
      estimatedTokens: 0n,
      estimatedCost: formatPicos(cost.picos)
    });
  }

  async record(
    input: Omit<UsageEventInput, 'costMicros' | 'costDecimal' | 'currency'>
  ): Promise<UsageRecordOutcome> {
    return this.recordWithPricing(input);
  }

  /** Trusted durable callers replay their admitted price; managed reservation snapshots remain authoritative. */
  async recordWithPricing(
    input: Omit<UsageEventInput, 'costMicros' | 'costDecimal' | 'currency'>,
    snapshot?: { pricing: Record<string, unknown> | null }
  ): Promise<UsageRecordOutcome> {
    const pinned = await this.monthly?.pricingForReceipt(
      input.tenantId,
      input.requestId,
      input.modelCatalogId ?? null
    );
    const pricing =
      pinned ??
      (snapshot
        ? snapshot.pricing
        : this.pricing
          ? await this.pricing.pricingFor({
              tenantId: input.tenantId,
              modelCatalogId: input.modelCatalogId ?? null,
              modelId: input.modelId,
              providerId: input.providerId ?? null
            })
          : null);
    // An absent provider usage report is not evidence of a free operation.
    const inference = pricing?.inferencePricing as Record<string, { unit?: string }> | undefined;
    const cost =
      input.errorCode === 'usage_unavailable'
        ? null
        : input.errorCode === 'admission_refused' && typeof pricing?.currency === 'string'
          ? { currency: pricing.currency, picos: 0n }
          : input.measurements?.length && inference?.[input.protocol]?.unit !== 'token'
            ? computeUnitCostPicos(pricing, input.measurements, input.protocol)
            : computeCostPicos(pricing, input.usage, {
                protocol: input.protocol,
                ...(typeof pricing?.providerKey === 'string'
                  ? { providerKey: pricing.providerKey }
                  : {})
              });
    const settled = await this.store.record({
      ...input,
      // Fresh metered traffic is platform billing even without a monthly cap.
      // Historical imports can explicitly retain legacy; direct providers use recordUnbilled.
      billingMode: input.billingMode ?? 'platform',
      costMicros: cost ? picosToMicros(cost.picos) : null,
      costDecimal: cost ? formatPicos(cost.picos) : null,
      currency: cost?.currency ?? null
    });
    return {
      outcome: settled.outcome,
      costMicros: cost ? microsAsNumber(picosToMicros(cost.picos)) : null,
      currency: cost?.currency ?? null
    };
  }
}
