import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UsageSummary } from '@tlaic/shared/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveUsersInsightPanel } from './ActiveUsersInsightPanel';
import { getTimeDistance } from './analysisTimeRange';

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

function usageWithCallers(count: number): UsageSummary {
  return {
    from: '2026-07-01T00:00:00.000Z',
    to: '2026-07-31T23:59:59.999Z',
    totals: {
      requestCount: count * 10,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreateTokens: 0,
      costCents: 0
    },
    byUser: Array.from({ length: count }, (_, index) => ({
      id: `user-${index + 1}`,
      label: `用户${index + 1}`,
      requestCount: (count - index) * 10,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreateTokens: 0,
      costCents: 0
    })),
    trend: []
  };
}

describe('ActiveUsersInsightPanel', () => {
  it('renders call-volume ranking from usage.byUser', () => {
    render(
      <ActiveUsersInsightPanel range={getTimeDistance('month')} usage={usageWithCallers(3)} />
    );

    expect(screen.getByText('活跃度排行')).toBeTruthy();
    expect(screen.getByText('用户1')).toBeTruthy();
    expect(screen.getByText('30')).toBeTruthy();
    expect(screen.queryByText('暂无活跃用户')).toBeNull();
  });

  it('renders relative heat bars for ranked callers', () => {
    const { container } = render(
      <ActiveUsersInsightPanel range={getTimeDistance('month')} usage={usageWithCallers(3)} />
    );

    const heats = container.querySelectorAll('.analysis-ranking-heat');
    expect(heats).toHaveLength(3);
    expect(heats[0]?.className).toContain('analysis-ranking-heat-level-4');
    expect(heats[2]?.className).toContain('analysis-ranking-heat-level-');
    expect(
      (heats[0]?.querySelector('.analysis-ranking-heat-fill') as HTMLElement | null)?.style.width
    ).toBe('100%');
  });

  it('paginates the ranking list when there are more than one page of callers', () => {
    render(
      <ActiveUsersInsightPanel range={getTimeDistance('month')} usage={usageWithCallers(8)} />
    );

    expect(screen.getByText('用户1')).toBeTruthy();
    expect(screen.queryByText('用户8')).toBeNull();

    const next = document.querySelector('.ant-pagination-next');
    expect(next).toBeTruthy();
    fireEvent.click(next!);

    expect(screen.getByText('用户8')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
  });

  it('shows an empty state when no callers produced volume', () => {
    render(
      <ActiveUsersInsightPanel
        range={getTimeDistance('month')}
        usage={{
          ...usageWithCallers(0),
          byUser: [
            {
              id: 'idle',
              label: '闲置',
              requestCount: 0,
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              cachedTokens: 0,
              implicitCacheHitTokens: 0,
              explicitCacheReadTokens: 0,
              explicitCacheCreateTokens: 0,
              costCents: 0
            }
          ]
        }}
      />
    );

    expect(screen.getByText('暂无活跃用户')).toBeTruthy();
  });
});
