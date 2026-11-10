// @vitest-environment-options {"url":"https://company.example/"}
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserManagementPage from './UserManagementPage';
import { apiGet, apiRequest } from '@keeco/shared/api/client';
vi.mock('@keeco/shared/api/client', async () => ({
  ...(await vi.importActual('@keeco/shared/api/client')),
  apiGet: vi.fn(),
  apiRequest: vi.fn()
}));

const { createUserMutate, deliveryMutate, loginEventsHook } = vi.hoisted(() => ({
  createUserMutate: vi.fn(),
  deliveryMutate: vi.fn(),
  loginEventsHook: vi.fn()
}));

vi.mock('@keeco/shared/auth', async () => ({
  ...(await vi.importActual('@keeco/shared/auth')),
  useCurrentUser: () => ({ id: 'operator' }),
  useCan: () => true
}));

vi.mock('@keeco/shared/hooks', () => ({
  useRoleGovernance: () => ({ data: { roles: [] } }),
  useUpdateUserRoles: () => ({ mutateAsync: vi.fn() }),
  useUsersTable: () => ({
    data: {
      data: [
        {
          id: 'user-1',
          tenantId: 'Tenant123456',
          email: 'user@example.com',
          displayName: '测试用户',
          status: 'active',
          teamId: 'leaf',
          teamName: '后端团队',
          roles: ['member'],
          passwordResetRequired: true,
          loginFailureCount: 0,
          createdAt: '2026-07-16T00:00:00Z',
          updatedAt: '2026-07-16T00:00:00Z'
        }
      ],
      pagination: { current: 1, pageSize: 20, total: 1 }
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useLoginEventsTable: (...args: unknown[]) => {
    loginEventsHook(...args);
    return {
      data: { data: [], pagination: { current: 1, pageSize: 20, total: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    };
  },
  useTeams: () => ({
    data: [
      { id: 'root', name: '研发中心' },
      { id: 'mid', name: '平台组', parentTeamId: 'root' },
      { id: 'leaf', name: '后端团队', parentTeamId: 'mid' }
    ],
    isLoading: false,
    error: null
  }),
  useDefaultInitialPasswordStatus: () => ({
    data: { configured: false },
    isLoading: false,
    error: null
  }),
  useCreateUser: () => ({ mutateAsync: createUserMutate, isPending: false }),
  useUserDelivery: () => ({
    mutateAsync: deliveryMutate,
    isPending: false,
    reset: vi.fn()
  }),
  useResetUserPassword: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useClearUserLoginFailures: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSuspendUser: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRestoreUser: () => ({ mutateAsync: vi.fn(), isPending: false })
}));

describe('UserManagementPage', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.mocked(apiGet).mockResolvedValue({ accountId: '01a1b3ec-a610-76c1-b261-a32a67281d0c' });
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
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  it('shows a concise user workflow with the complete team path', () => {
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('统一管理租户用户、登录安全状态与登录记录。')).toBeNull();
    expect(screen.getByRole('button', { name: '邀请成员' })).toBeTruthy();
    expect(screen.getByText(/研发中心 \/ 平台组 \/ 后端团队/)).toBeTruthy();
    expect(loginEventsHook).not.toHaveBeenCalled();
  });

  it('invites an existing account instead of setting a shared initial password', async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      id: 'invitation',
      code: 'synthetic-invitation',
      expiresAt: '2030-01-01T00:00:00Z'
    });
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );
    expect(apiRequest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '邀请成员' }));
    expect(screen.queryByLabelText('租户初始密码')).toBeNull();
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith('/api/v1/enterprise-codes', {
        method: 'POST',
        body: expect.objectContaining({ label: '成员邀请', expiresAt: expect.any(String) })
      })
    );
    expect(createUserMutate).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: '复制邀请链接' })).toBeTruthy();
  });

  it('retries only the account ID read and never substitutes the member ID or email', async () => {
    const accountId = '01a1b3ec-a610-76c1-b261-a32a67281d0c';
    vi.mocked(apiGet)
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce({ accountId });
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/console/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );
    fireEvent.click(screen.getByRole('button', { name: '测试用户' }));
    expect(await screen.findByText('读取失败')).toBeTruthy();
    expect(screen.queryByText('user-1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText(accountId)).toBeTruthy();
    expect(apiGet).toHaveBeenCalledTimes(2);
  });

  it('keeps unavailable credential actions out of member administration', async () => {
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/console/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );
    fireEvent.click(screen.getByRole('button', { name: '测试用户' }));
    fireEvent.click(screen.getByText('登录安全操作'));
    expect(screen.getByText('暂不可用，统一账号密码由账号本人管理。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '读取临时密码' })).toBeNull();
    expect(deliveryMutate).not.toHaveBeenCalled();
  });
});
