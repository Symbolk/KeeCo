import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '@keeco/shared/api/endpoints';
import { AccountWorkContexts } from '@keeco/components/advanced/auth/AccountWorkContexts';

vi.mock('@keeco/shared/auth/useCurrentUser', () => ({
  useAuth: () => ({ user: { id: 'user-member', roles: ['member'] } })
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderContexts() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountWorkContexts />
    </QueryClientProvider>
  );
}

describe('account memberships', () => {
  it('shows the account-owned membership state without claiming an administrator role', async () => {
    vi.spyOn(authApi, 'workContexts').mockResolvedValue({
      accountId: 'account-1',
      contexts: [
        {
          id: 'user-member',
          tenantId: 'tenant-1',
          name: '当前企业',
          kind: 'organization',
          state: 'active',
          requiresEnterpriseAuthentication: false,
          teams: [{ id: 'team-fulltime', name: '全职' }]
        },
        {
          id: 'user-platform',
          tenantId: 'platform-1',
          name: '团队邀请',
          kind: 'team',
          state: 'invited',
          requiresEnterpriseAuthentication: true
        }
      ]
    });
    renderContexts();
    expect(await screen.findByText('当前企业')).toBeTruthy();
    expect(screen.getByText('已加入')).toBeTruthy();
    expect(screen.getByText('全职')).toBeTruthy();
    expect(screen.queryByText('当前身份')).toBeNull();
    expect(screen.queryByText('设置个人空间')).toBeNull();
    expect(screen.getByText('待加入')).toBeTruthy();
    expect(screen.queryByText('管理员')).toBeNull();
  });

  it('shows an error instead of inventing memberships when the endpoint is unavailable', async () => {
    vi.spyOn(authApi, 'workContexts').mockRejectedValue(new Error('Unavailable'));
    renderContexts();
    expect((await screen.findByRole('alert')).textContent).toContain('企业与团队读取失败');
    expect(screen.queryByText('当前身份')).toBeNull();
  });
});
