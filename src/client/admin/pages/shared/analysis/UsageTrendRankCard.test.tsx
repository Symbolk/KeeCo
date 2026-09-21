import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UsageSummary } from '@tlaic/shared/api';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTimeDistance } from './analysisTimeRange';
import { UsageTrendRankCard } from './UsageTrendRankCard';

beforeAll(async () => {
  if (!i18n.isInitialized) {
    await i18n.use(initReactI18next).init({
      lng: 'zh-CN',
      fallbackLng: 'zh-CN',
      resources: { 'zh-CN': { translation: {} } },
      interpolation: { escapeValue: false }
    });
  }
});

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sampleUsage(): UsageSummary {
  return {
    from: '2026-07-01T00:00:00.000Z',
    to: '2026-07-31T23:59:59.999Z',
    totals: {
      requestCount: 30,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 300,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreateTokens: 0,
      costCents: 90,
      cost: 0.9
    },
    byUser: [
      {
        id: 'u1',
        label: '成员甲',
        requestCount: 20,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 200,
        cachedTokens: 0,
        implicitCacheHitTokens: 0,
        explicitCacheReadTokens: 0,
        explicitCacheCreateTokens: 0,
        costCents: 60,
        cost: 0.6
      },
      {
        id: 'u2',
        label: '成员乙',
        requestCount: 10,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 100,
        cachedTokens: 0,
        implicitCacheHitTokens: 0,
        explicitCacheReadTokens: 0,
        explicitCacheCreateTokens: 0,
        costCents: 30,
        cost: 0.3
      }
    ],
    trend: [
      {
        bucket: '2026-07-01T00:00:00.000Z',
        requestCount: 10,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 100,
        cachedTokens: 0,
        implicitCacheHitTokens: 0,
        explicitCacheReadTokens: 0,
        explicitCacheCreateTokens: 0,
        costCents: 30,
        cost: 0.3,
        successCount: 10,
        failureCount: 0
      },
      {
        bucket: '2026-07-02T00:00:00.000Z',
        requestCount: 20,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 200,
        cachedTokens: 0,
        implicitCacheHitTokens: 0,
        explicitCacheReadTokens: 0,
        explicitCacheCreateTokens: 0,
        costCents: 60,
        cost: 0.6,
        successCount: 20,
        failureCount: 0
      }
    ]
  };
}

describe('UsageTrendRankCard', () => {
  it('renders relative heat bars for member usage ranking', () => {
    const { container } = render(
      <UsageTrendRankCard
        scope="tenant"
        usage={sampleUsage()}
        metric="requests"
        range={getTimeDistance('month')}
        chartTypes={['column']}
        onChartTypesChange={() => undefined}
        onMetricChange={() => undefined}
      />
    );

    expect(screen.getByText('成员用量排名')).toBeTruthy();
    const heats = container.querySelectorAll('.analysis-ranking-heat');
    expect(heats).toHaveLength(2);
    expect(heats[0]?.className).toContain('analysis-ranking-heat-level-4');
    expect(
      (heats[0]?.querySelector('.analysis-ranking-heat-fill') as HTMLElement | null)?.style.width
    ).toBe('100%');
  });

  it('keeps heat ranking aligned when switching metric tabs', () => {
    const onMetricChange = vi.fn();
    const { rerender, container } = render(
      <UsageTrendRankCard
        scope="tenant"
        usage={sampleUsage()}
        metric="requests"
        range={getTimeDistance('month')}
        chartTypes={['column']}
        onChartTypesChange={() => undefined}
        onMetricChange={onMetricChange}
      />
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Token' }));
    expect(onMetricChange).toHaveBeenCalledWith('tokens');

    rerender(
      <UsageTrendRankCard
        scope="tenant"
        usage={sampleUsage()}
        metric="tokens"
        range={getTimeDistance('month')}
        chartTypes={['column']}
        onChartTypesChange={() => undefined}
        onMetricChange={onMetricChange}
      />
    );

    expect(container.querySelectorAll('.analysis-ranking-heat')).toHaveLength(2);
    expect(screen.getByText('200.00')).toBeTruthy();
  });
});
