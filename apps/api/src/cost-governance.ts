import { billingPeriod, MonthlyBudgetError } from '@keeco/usage';

type Dimension = 'summary' | 'trend' | 'agent' | 'model';

export interface CostGroup {
  dimension: Dimension;
  id: string | null;
  label: string | null;
  requests: number;
  attempts?: number;
  success: number;
  failure: number;
  input: number | null;
  output: number | null;
  tokens: number | null;
  implicitRead: number | null;
  explicitRead: number | null;
  cacheWrite: number | null;
  missingTokens: number;
  missingCost: number;
  missingRate: number;
  missingRateCurrencies: string[];
  directBilling: number;
  costs: { currency: string; amount: string }[];
}

/** Raw currency amounts remain independent even when a historical FX rate is missing. */
export async function tenantCostGovernance(
  store: CostGovernanceStore,
  tenantId: string,
  query: Record<string, unknown>
) {
  if (query.tenantId !== tenantId) throw new MonthlyBudgetError('cost_scope_mismatch', 403);
  const from = typeof query.from === 'string' ? Date.parse(query.from) : NaN;
  const to = typeof query.to === 'string' ? Date.parse(query.to) : NaN;
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    to <= from ||
    to - from > 366 * 86400000 ||
    (query.interval !== 'hour' && query.interval !== 'day')
  ) {
    throw new MonthlyBudgetError('invalid_cost_range', 400);
  }
  const { groups, cycleDay } = await store.read(
    tenantId,
    new Date(from).toISOString(),
    new Date(to).toISOString(),
    query.interval
  );
  return {
    billingPeriod: cycleDay === null ? null : billingPeriod(new Date(), cycleDay),
    tenantId,
    generatedAt: new Date().toISOString(),
    summary: groups.find((row) => row.dimension === 'summary') ?? null,
    trend: groups
      .filter((row) => row.dimension === 'trend')
      .sort((a, b) => a.id!.localeCompare(b.id!)),
    byAgent: groups.filter((row) => row.dimension === 'agent'),
    byModel: groups.filter((row) => row.dimension === 'model'),
    // The ledger has no API key identity. Never infer it from the client or credential fields.
    apiKeyAttribution: 'unavailable'
  };
}

export interface CostGovernanceStore {
  read(
    tenantId: string,
    from: string,
    to: string,
    interval: 'hour' | 'day'
  ): Promise<{ groups: CostGroup[]; cycleDay: number | null }>;
}
