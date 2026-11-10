import dayjs from 'dayjs';
import { apiGet } from '@keeco/shared/api';

export interface CostGroup {
  id: string | null;
  label: string | null;
  requests: number;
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
  directBilling: number;
  costs: { currency: string; amount: string }[];
}

export interface CostReport {
  tenantId: string;
  generatedAt: string;
  billingPeriod: { start: string; end: string } | null;
  summary: CostGroup | null;
  trend: CostGroup[];
  byAgent: CostGroup[];
  byModel: CostGroup[];
  apiKeyAttribution: 'unavailable';
}

export type CostPeriod = 'day' | 'week' | 'month' | 'year' | 'billing' | 'custom';
export type CostRange = { period: CostPeriod; start: string; end: string };
export const periodOptions = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
  { value: 'billing', label: '结算周期' },
  { value: 'custom', label: '自定义' }
] as const;

export function ledgerDate(date: Date) {
  return new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function presetRange(
  period: CostPeriod,
  end: string,
  billing?: CostReport['billingPeriod']
): CostRange {
  if (period === 'billing' && billing) {
    return {
      period,
      start: ledgerDate(new Date(billing.start)),
      end: ledgerDate(new Date(Date.parse(billing.end) - 1))
    };
  }
  const last = dayjs(end);
  const first =
    period === 'year'
      ? last.startOf('year')
      : period === 'month'
        ? last.startOf('month')
        : period === 'week'
          ? last.subtract(6, 'day')
          : last;
  return { period, start: first.format('YYYY-MM-DD'), end };
}

export function readCostRange(params: URLSearchParams): CostRange {
  const period = periodOptions.find((item) => item.value === params.get('period'))?.value ?? 'week';
  const start = params.get('start'),
    end = params.get('end');
  if (
    start &&
    end &&
    [start, end].every(
      (x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && dayjs(x).format('YYYY-MM-DD') === x
    ) &&
    start <= end &&
    dayjs(end).diff(start, 'days') < 366
  )
    return { period, start, end };
  return presetRange('week', ledgerDate(new Date()));
}

export function rangeBounds(range: CostRange) {
  const from = new Date(range.start + 'T00:00:00+08:00');
  const inclusiveEnd = new Date(range.end + 'T00:00:00+08:00');
  return {
    from: from.toISOString(),
    to: new Date(inclusiveEnd.getTime() + 86400000).toISOString()
  };
}

export async function fetchCostReport(tenantId: string, range: CostRange, signal?: AbortSignal) {
  const result = await apiGet<CostReport>('/api/v1/billing/cost-governance', {
    query: {
      tenantId,
      ...rangeBounds(range),
      interval: range.start === range.end ? 'hour' : 'day'
    },
    signal
  });
  if (result.tenantId !== tenantId) throw new Error('企业范围已变化，请重新读取。');
  return result;
}

export function countLabel(value: number | null) {
  return value === null ? '未返回' : value.toLocaleString('zh-CN');
}

export function moneyLabel(row: CostGroup) {
  if (!row.costs.length) return row.directBilling === row.requests ? '提供方直接结算' : '未返回';
  const costs = row.costs.map(({ currency, amount }) => {
    const prefix = currency === 'CNY' ? '¥' : currency === 'USD' ? 'US$' : currency + ' ';
    const [whole, decimal = ''] = amount.split('.');
    return (
      prefix +
      whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
      '.' +
      decimal.replace(/0+$/, '').padEnd(2, '0')
    );
  });
  return costs.join(' · ') + (row.missingCost ? '（部分）' : '');
}

export const apiKeyUnavailable = '当前计量记录未提供 API Key 归因。';
