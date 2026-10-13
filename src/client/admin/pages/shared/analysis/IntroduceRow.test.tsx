import { cleanup, render, screen } from '@testing-library/react';
import type { ObservabilityHealthScore } from '@keeco/shared/api';
import { afterEach, describe, expect, it } from 'vitest';
import { getTimeDistance } from './analysisTimeRange';
import { IntroduceRow } from './IntroduceRow';

afterEach(cleanup);

describe('IntroduceRow', () => {
  it('omits the health KPI instead of rendering NaN when the score is missing', () => {
    const { container } = render(
      <IntroduceRow
        scope="tenant"
        range={getTimeDistance('month')}
        health={{} as ObservabilityHealthScore}
      />
    );

    expect(screen.queryByText('工作区健康')).toBeNull();
    expect(screen.queryByText('NaN%')).toBeNull();
    const row = container.querySelector('.analysis-introduce-row');
    expect(row?.getAttribute('data-kpi-count')).toBe('4');
    expect((row as HTMLElement | null)?.style.getPropertyValue('--analysis-kpi-count')).toBe('4');
  });

  it('uses the five-card layout when health score is available', () => {
    const { container } = render(
      <IntroduceRow
        scope="tenant"
        range={getTimeDistance('month')}
        health={
          {
            score: 88,
            label: 'good',
            tone: 'green',
            reasons: [],
            source: 'test'
          } as ObservabilityHealthScore
        }
      />
    );

    expect(screen.getByText('工作区健康')).toBeTruthy();
    const row = container.querySelector('.analysis-introduce-row');
    expect(row?.getAttribute('data-kpi-count')).toBe('5');
    expect((row as HTMLElement | null)?.style.getPropertyValue('--analysis-kpi-count')).toBe('5');
  });
});
