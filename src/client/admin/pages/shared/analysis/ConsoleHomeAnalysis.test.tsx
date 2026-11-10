import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UsageSummary, UsageTotals } from '@keeco/shared/api';
import { ConsoleHomeAnalysis } from './ConsoleHomeAnalysis';
import { getRecentDays } from './analysisTimeRange';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { roles: [], tenantId: 'enterprise' } }),
  hasPermission: () => false
}));
afterEach(cleanup);
const totals: UsageTotals = {
  requestCount: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cachedTokens: 0,
  implicitCacheHitTokens: 0,
  explicitCacheReadTokens: 0,
  explicitCacheCreateTokens: 0,
  costCents: 0,
  cost: 0
};
function renderHome(usage?: UsageSummary) {
  return render(
    <MemoryRouter>
      <ConsoleHomeAnalysis
        range={getRecentDays(7)}
        usage={usage}
        loading={false}
        memberCount={200}
      />
    </MemoryRouter>
  );
}

describe('console home usage projection', () => {
  it('distinguishes unavailable usage from a successful empty result', () => {
    const view = renderHome();
    expect(
      screen.getByText('本期调用').closest('section')?.querySelector('strong')?.textContent
    ).toBe('—');
    expect(screen.getAllByText('数据暂不可用')).toHaveLength(4);
    view.unmount();
    renderHome({
      from: '',
      to: '',
      totals,
      trend: [],
      byModel: [],
      byUser: [],
      byAgent: [],
      activeUserCount: 0
    });
    expect(
      screen.getByText('本期调用').closest('section')?.querySelector('strong')?.textContent
    ).toBe('0');
    expect(screen.getByText('暂无模型用量')).toBeTruthy();
    expect(screen.queryByText('数据暂不可用')).toBeNull();
  });
  it('does not pass a known subtotal off as the entire period cost or fill missing metering with zero', () => {
    renderHome({
      from: '',
      to: '',
      totals: {
        ...totals,
        requestCount: 2,
        cost: '3.20',
        pricingStatus: 'partial',
        unpricedRequestCount: 1,
        missingUsageRequestCount: 1
      }
    });
    const metric = (label: string) =>
      screen.getByText(label).closest('section')?.querySelector('strong')?.textContent;
    expect(metric('本期成本')).toBe('—');
    expect(metric('本期 Token')).toBe('—');
    expect(metric('本期调用')).toBe('2');
    expect(screen.getByText(/部分请求缺少价格/).getAttribute('role')).toBe('status');
    expect(screen.queryByText(/尚未归集/)).toBeNull();
  });
  it('uses the full-window caller count and keeps model and agent rankings separate', () => {
    renderHome({
      from: '',
      to: '',
      totals: { ...totals, requestCount: 120, totalTokens: 18_420_000 },
      trend: [],
      activeUserCount: 120,
      byUser: [{ ...totals, id: 'member', label: '成员甲', requestCount: 20 }],
      byModel: [{ ...totals, id: 'model', label: '模型甲', requestCount: 70 }],
      byAgent: [{ ...totals, id: 'agent', label: '智能体甲', requestCount: 50 }]
    });
    expect(screen.getByText('占成员 60%')).toBeTruthy();
    expect(screen.getByText('18.42 M')).toBeTruthy();
    const modelSection = screen.getByText('模型用量').closest('section')!;
    expect(within(modelSection).getByText('模型甲')).toBeTruthy();
    expect(within(modelSection).queryByText('智能体甲')).toBeNull();
    expect(screen.getByText('智能体甲')).toBeTruthy();
  });
});
