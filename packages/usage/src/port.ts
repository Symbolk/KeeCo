import type { UsageEventInput, UsageEventRecord, UsageRange, UsageTotals } from './types.js';

/**
 * Usage ledger port. `record` is idempotent on (tenantId, requestId): the
 * first write wins, redeliveries report 'duplicate' and never mutate the
 * stored event — billing identity beats delivery count.
 */
export interface UsageStore {
  record(input: UsageEventInput): Promise<{ outcome: 'recorded' | 'duplicate' }>;
  list(tenantId: string, range?: UsageRange): Promise<UsageEventRecord[]>;
  totals(tenantId: string, range?: UsageRange): Promise<UsageTotals>;
}
