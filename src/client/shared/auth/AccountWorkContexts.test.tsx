import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '../api/endpoints';
import { AccountWorkContexts } from './AccountWorkContexts';

vi.mock('./useCurrentUser', () => ({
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

describe('account work identities', () => {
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
          requiresEnterpriseAuthentication: false
        },
        {
          id: 'user-platform',
          tenantId: 'platform-1',
          name: '平台邀请',
          kind: 'platform',
          state: 'invited',
          requiresEnterpriseAuthentication: true
        }
      ]
    });
    renderContexts();
    expect(await screen.findByText('当前企业')).toBeTruthy();
    expect(screen.getByText('当前身份')).toBeTruthy();
    expect(screen.getByText('待加入')).toBeTruthy();
    expect(screen.queryByText('管理员')).toBeNull();
  });

  it('shows an error instead of inventing memberships when the endpoint is unavailable', async () => {
    vi.spyOn(authApi, 'workContexts').mockRejectedValue(new Error('Unavailable'));
    renderContexts();
    expect((await screen.findByRole('alert')).textContent).toContain('工作身份读取失败');
    expect(screen.queryByText('当前身份')).toBeNull();
  });
});
