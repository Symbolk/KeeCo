import type { ModelUsageHistoryPage, ModelUsageHistoryQuery } from '@keeco/contracts/model-usage';
import type { UsageHistorySubject } from './model-usage-history.js';
import type { CurrencyRow, TotalsRow } from '../usage-statistics-projection.js';
export type UsageDimension =
  | 'tenant'
  | 'provider'
  | 'model'
  | 'user'
  | 'agent'
  | 'status'
  | 'operation'
  | 'instance'
  | 'application'
  | 'team'
  | 'api_key';
export interface UsageStatisticsFilter {
  tenantId: string | null;
  from: string;
  to: string;
  accountId?: string;
  userId?: string;
  teamId?: string;
}
export type UsageGroup = TotalsRow & { id: string; label: string; currency?: string | null };
export interface UsageStatisticsData {
  totals: CurrencyRow[];
  currencies: Partial<Record<UsageDimension, UsageGroup[]>>;
  breakdowns: Partial<Record<UsageDimension, UsageGroup[]>>;
  trend: (TotalsRow & {
    bucket: string;
    success_count: number;
    failure_count: number;
    active_user_count: number;
    latency_p50_ms: number | null;
    latency_p95_ms: number | null;
  })[];
  trendCurrencies: (CurrencyRow & { id: string; label: string })[];
  activeUsers: number;
  evidence: {
    last: Date | null;
    successful: Date | null;
    missing_usage: number;
    unpriced: number;
    unconverted: number;
  };
  delivery: { pending: number; failed: number; oldest: Date | null };
}
export interface UsageStatisticsSnapshot {
  history(
    tenantId: string,
    subject: UsageHistorySubject,
    filters: ModelUsageHistoryQuery
  ): Promise<ModelUsageHistoryPage>;
  cycleDay(tenantId: string): Promise<number | null>;
  selfFilter(
    tenantId: string,
    userId: string
  ): Promise<{ accountId: string } | { userId: string } | null>;
  read(
    filter: UsageStatisticsFilter,
    sections: Set<string>,
    interval: string,
    platform: boolean
  ): Promise<UsageStatisticsData>;
  memberQuota(tenantId: string, userId: string, period: string): Promise<unknown>;
}
export interface UsageStatisticsStore {
  snapshot<T>(
    work: (view: UsageStatisticsSnapshot) => Promise<T>,
    tenantId?: string | null
  ): Promise<T>;
}
