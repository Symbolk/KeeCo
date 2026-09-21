import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserManagementPage from './UserManagementPage';

const { createUserMutate, deliveryMutate, loginEventsHook } = vi.hoisted(() => ({
  createUserMutate: vi.fn(),
  deliveryMutate: vi.fn(),
  loginEventsHook: vi.fn()
}));

vi.mock('@tlaic/shared/hooks', () => ({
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
    expect(screen.getByRole('button', { name: '创建用户' })).toBeTruthy();
    expect(screen.getByText('研发中心 / 平台组 / 后端团队')).toBeTruthy();
    expect(loginEventsHook).not.toHaveBeenCalled();
  });

  it('collects and submits a tenant initial password when it is not configured', async () => {
    createUserMutate.mockResolvedValue({});
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.click(screen.getByRole('button', { name: '创建用户' }));
    fireEvent.change(screen.getByLabelText('姓名'), { target: { value: '测试用户' } });
    fireEvent.change(screen.getByLabelText('登录账号'), {
      target: { value: 'test-user@example.com' }
    });
    fireEvent.change(screen.getByLabelText('租户初始密码'), {
      target: { value: 'TenantPassword.1' }
    });
    fireEvent.change(screen.getByLabelText('确认初始密码'), {
      target: { value: 'TenantPassword.1' }
    });
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));

    await waitFor(() =>
      expect(createUserMutate).toHaveBeenCalledWith({
        displayName: '测试用户',
        email: 'test-user@example.com',
        role: 'member',
        defaultInitialPassword: 'TenantPassword.1'
      })
    );
  });

  it('loads the authorized temporary password only after an explicit request', async () => {
    deliveryMutate.mockResolvedValue({
      user: { id: 'user-1' },
      passwordChangeRequired: true,
      temporaryPassword: 'Temporary.Password.2026'
    });
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/users?tid=Tenant123456']}>
          <UserManagementPage />
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.click(screen.getByText('测试用户'));
    expect(screen.queryByLabelText('临时密码')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '读取临时密码' }));

    await waitFor(() => expect(deliveryMutate).toHaveBeenCalledWith('user-1'));
    await waitFor(() =>
      expect((screen.getByLabelText('临时密码') as HTMLInputElement).value).toBe(
        'Temporary.Password.2026'
      )
    );
  });
});
