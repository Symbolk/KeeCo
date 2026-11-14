import { MonthlyBudgetError } from './budget-error.js';
import { decimalToPicos } from './money.js';
import type { UsageEventInput, UsageEventRecord } from './types.js';
import type { FundingSource } from './account-budget.js';
export function receiptAmount(input: UsageEventInput): bigint | null {
  return input.costDecimal != null
    ? decimalToPicos(input.costDecimal)
    : input.costMicros != null
      ? input.costMicros * 1_000_000n
      : null;
}
export function resolveReceiptAttribution(
  input: UsageEventInput,
  facts: {
    reserved: boolean;
    accountId: string | null;
    fundingSource: FundingSource | null;
    directProviderBelongsToSubject: boolean;
  }
) {
  let fundingSource = facts.fundingSource;
  if (input.billingMode === 'provider-direct') {
    if (facts.reserved || receiptAmount(input) !== null || !facts.directProviderBelongsToSubject)
      throw new MonthlyBudgetError('billing_source_conflict', 409);
    // A trusted local owner has no cloud account. Preserve that absence;
    // provider-direct receipts do not mint an account or platform funding source.
    fundingSource = facts.accountId ? { kind: 'account', ownerId: facts.accountId } : null;
  }
  if (
    (input.accountId != null && input.accountId !== facts.accountId) ||
    (input.fundingSource != null &&
      (input.fundingSource.kind !== fundingSource?.kind ||
        input.fundingSource.ownerId !== fundingSource?.ownerId))
  )
    throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
  return {
    accountId: facts.accountId,
    fundingSource,
    billingMode: facts.reserved ? ('platform' as const) : (input.billingMode ?? 'legacy')
  };
}
/** An uncertain receipt may be completed, but never reassigned or charged twice. */
export function validateReservedReceipt(input: UsageEventInput, previous: UsageEventRecord): void {
  if (
    previous.subjectUserId !== (input.subjectUserId ?? null) ||
    previous.modelCatalogId !== (input.modelCatalogId ?? null) ||
    previous.modelId !== input.modelId ||
    previous.routeId !== (input.routeId ?? null) ||
    previous.providerId !== (input.providerId ?? null) ||
    previous.protocol !== input.protocol ||
    (previous.logicalRequestId ?? null) !== (input.logicalRequestId ?? null) ||
    (previous.attemptIndex ?? null) !== (input.attemptIndex ?? null)
  )
    throw new MonthlyBudgetError('billing_receipt_identity_conflict', 409);
  const amount = receiptAmount(input);
  if (
    previous.costDecimal != null &&
    amount !== null &&
    (decimalToPicos(previous.costDecimal) !== amount ||
      previous.currency !== input.currency ||
      previous.usage.totalTokens !== input.usage.totalTokens ||
      previous.usage.promptTokens !== input.usage.promptTokens ||
      previous.usage.completionTokens !== input.usage.completionTokens ||
      JSON.stringify(previous.measurements ?? null) !== JSON.stringify(input.measurements ?? null))
  )
    throw new MonthlyBudgetError('billing_receipt_conflict', 409);
}
