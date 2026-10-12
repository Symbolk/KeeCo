import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { UsageCallVolumePeriod } from './UsageCallVolumeChart';
import type { UsageInsightMetric } from './UsageInsightBoard';
import { buildUsageCallVolumeQueryParams } from './UsageCallVolumeChart';
import { useUsageInsightControls } from './useUsageInsightControls';

describe('useUsageInsightControls combination contract', () => {
  it('keeps all twelve time-range and metric combinations complete during sequential changes', () => {
    const periods: UsageCallVolumePeriod[] = ['day', 'week', 'month', 'year'];
    const metrics: UsageInsightMetric[] = ['tokens', 'cost', 'requests'];
    const sections = 'totals,trend_basic,by_team';
    const usageScope = { teamId: 'team-a', userId: 'user-a' };
    const { result } = renderHook(() =>
      useUsageInsightControls('tokens', sections, 'month', usageScope)
    );

    for (const [periodIndex, period] of periods.entries()) {
      for (const [metricIndex, metric] of metrics.entries()) {
        const anchorDate = new Date(2026, periodIndex + metricIndex, 10 + metricIndex, 12);

        act(() => {
          result.current.setPeriod(period);
          result.current.setActiveMetric(metric);
          result.current.setAnchorDate(anchorDate);
        });

        expect(result.current.queryParams).toEqual({
          ...buildUsageCallVolumeQueryParams(period, anchorDate, metric, sections),
          ...usageScope
        });
      }
    }
  });

  it('rebuilds the complete query when section and scope dimensions change', () => {
    const initialProps = {
      sections: 'totals,trend_basic',
      scope: { teamId: 'team-a', userId: 'user-a' }
    };
    const { result, rerender } = renderHook(
      ({ sections, scope }) => useUsageInsightControls('requests', sections, 'week', scope),
      { initialProps }
    );

    rerender({
      sections: 'totals,trend_basic,by_model',
      scope: { teamId: 'team-b', userId: 'user-b' }
    });

    expect(result.current.queryParams).toEqual({
      ...buildUsageCallVolumeQueryParams(
        'week',
        result.current.anchorDate,
        'requests',
        'totals,trend_basic,by_model'
      ),
      teamId: 'team-b',
      userId: 'user-b'
    });
  });
});
