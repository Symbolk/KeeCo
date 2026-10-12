import { describe, expect, it } from 'vitest';
import type { UsageBillingPeriod, UsageTrendPoint } from '../../shared/api';
import {
  buildUsageCallVolumeQueryParams,
  drilldownUsageCallVolumePeriod,
  formatBillingPeriodRange,
  normalizeUsageCallVolumeTrend
} from './UsageCallVolumeChart';

const billingPeriod: UsageBillingPeriod = {
  cycleDay: 6,
  key: '2026-08',
  start: '2026-08-06T00:00:00+08:00',
  end: '2026-09-06T00:00:00+08:00'
};

describe('billing-cycle usage range', () => {
  it('builds the billing shortcut query without a natural-month range', () => {
    expect(
      buildUsageCallVolumeQueryParams(
        'billing',
        new Date(2026, 8, 1),
        'tokens',
        'totals,trend_basic'
      )
    ).toEqual({
      period: 'billing',
      interval: 'day',
      sections: 'totals,trend_basic',
      metric: 'tokens'
    });
  });

  it('normalizes every day in the backend-resolved half-open billing range', () => {
    const point: UsageTrendPoint = {
      bucket: '2026-08-05T16:00:00.000Z',
      requestCount: 2,
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreateTokens: 0,
      costCents: 3,
      successCount: 2,
      failureCount: 0
    };

    const trend = normalizeUsageCallVolumeTrend(
      [point],
      'billing',
      new Date(2026, 8, 1),
      billingPeriod
    );

    expect(trend).toHaveLength(31);
    expect(trend[0]?.requestCount).toBe(2);
    expect(trend.at(-1)?.requestCount).toBe(0);
  });

  it('formats 6th-to-5th inclusively and drills a billing day down', () => {
    expect(formatBillingPeriodRange(billingPeriod)).toBe('2026-08-06 ～ 2026-09-05');
    expect(drilldownUsageCallVolumePeriod('billing', '2026-08-12T00:00:00.000Z')?.period).toBe(
      'day'
    );
  });
});
