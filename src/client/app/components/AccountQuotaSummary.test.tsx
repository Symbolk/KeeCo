import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import AccountQuotaSummary from './AccountQuotaSummary';
afterEach(cleanup);
describe('account member quota summary', () => {
  it('shows each enterprise allowance separately', () => {
    const quota = {
      tenantId: 'org',
      subjectType: 'account' as const,
      subjectId: 'account',
      month: '2026-10',
      tokenLimit: 0,
      costLimitCents: 200000,
      usedTokens: 100,
      usedCostCents: 742
    };
    render(
      <AccountQuotaSummary
        hasError={false}
        data={[
          {
            tenantId: 'org',
            tenantName: '通明湖中心',
            kind: 'organization',
            status: 'available',
            quota
          },
          {
            tenantId: 'org2',
            tenantName: '另一企业',
            kind: 'organization',
            status: 'available',
            quota: { ...quota, costLimitCents: 1000 }
          }
        ]}
      />
    );
    expect(screen.getByText('通明湖中心 · 企业提供的额度')).toBeTruthy();
    expect(screen.getByText('￥7.42 / ￥2,000.00')).toBeTruthy();
    expect(screen.getByText('￥7.42 / ￥10.00')).toBeTruthy();
    expect(screen.queryByText(/2,010/)).toBeNull();
  });
  it('never turns failed or stale reads into unset limits', () => {
    render(<AccountQuotaSummary hasError data={[]} />);
    expect(screen.getByText('额度读取失败，请稍后重试')).toBeTruthy();
    expect(screen.queryByText(/未设置/)).toBeNull();
  });
  it('supports an independent personal account', () => {
    render(<AccountQuotaSummary hasError={false} data={[]} />);
    expect(screen.getByText('暂无企业提供的额度；个人自配供应商不扣平台额度')).toBeTruthy();
  });
});
