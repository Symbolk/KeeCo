import type { UsageStore } from './port.js';
import { decimalToPicos, picosToMicros } from './money.js';
import { NonModelMemoryLedger } from './nonmodel-memory.js';
import type {
  CurrencyTotal,
  UsageEventInput,
  UsageEventRecord,
  UsageRange,
  UsageStatus,
  UsageTotals
} from './types.js';

function withDefaults(input: UsageEventInput, createdAt: string): UsageEventRecord {
  return {
    ...input,
    subjectUserId: input.subjectUserId ?? null,
    modelCatalogId: input.modelCatalogId ?? null,
    routeId: input.routeId ?? null,
    providerId: input.providerId ?? null,
    errorCode: input.errorCode ?? null,
    costMicros: input.costMicros ?? null,
    currency: input.currency ?? null,
    createdAt
  };
}

function inRange(createdAt: string, range?: UsageRange): boolean {
  if (range?.from && createdAt < range.from) return false;
  if (range?.to && createdAt >= range.to) return false;
  return true;
}

export function summarize(rows: readonly UsageEventRecord[]): UsageTotals {
  const byStatus = {} as Record<UsageStatus, number>;
  const cost = new Map<string, bigint>();
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  const unpricedRequests = new Set<string>();
  const logical = new Map<string, UsageEventRecord>();
  for (const row of rows) {
    const key = `${row.tenantId}/${row.logicalRequestId ?? row.requestId}`;
    if ((logical.get(key)?.attemptIndex ?? 0) <= (row.attemptIndex ?? 0)) logical.set(key, row);
    promptTokens += row.usage.promptTokens;
    completionTokens += row.usage.completionTokens;
    totalTokens += row.usage.totalTokens;
    if ((row.costDecimal == null && row.costMicros === null) || row.currency === null) {
      unpricedRequests.add(key);
    } else {
      cost.set(
        row.currency,
        (cost.get(row.currency) ?? 0n) +
          (row.costDecimal != null ? decimalToPicos(row.costDecimal) : row.costMicros! * 1_000_000n)
      );
    }
  }
  const costByCurrency: CurrencyTotal[] = [...cost.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, picos]) => ({ currency, micros: picosToMicros(picos).toString() }));
  for (const row of logical.values()) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
  return {
    requests: logical.size,
    byStatus,
    promptTokens,
    completionTokens,
    totalTokens,
    costByCurrency,
    unpricedRequests: unpricedRequests.size
  };
}

/** Process-local store: single-node development and tests. */
export class InMemoryUsageStore extends NonModelMemoryLedger implements UsageStore {
  private readonly rows = new Map<string, UsageEventRecord>();

  async record(input: UsageEventInput): Promise<{ outcome: 'recorded' | 'duplicate' }> {
    const key = `${input.tenantId} ${input.requestId}`;
    if (this.rows.has(key)) return { outcome: 'duplicate' };
    this.rows.set(key, withDefaults(input, new Date().toISOString()));
    return { outcome: 'recorded' };
  }

  async list(tenantId: string, range?: UsageRange): Promise<UsageEventRecord[]> {
    return [...this.rows.values()]
      .filter((row) => row.tenantId === tenantId && inRange(row.createdAt, range))
      .sort((a, b) =>
        a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? -1 : 1
      );
  }

  async totals(tenantId: string, range?: UsageRange): Promise<UsageTotals> {
    return summarize(await this.list(tenantId, range));
  }
}
