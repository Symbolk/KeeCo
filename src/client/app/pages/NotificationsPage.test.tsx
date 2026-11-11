import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationsApi } from '@keeco/plugins/builtin/sessions/client/api/endpoints';
import NotificationsPage from './NotificationsPage';

const sharedMock = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useAppNotifications: vi.fn(),
  useMarkAppNotificationRead: vi.fn()
}));

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return { ...actual, useAuth: sharedMock.useAuth };
});

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useAppNotifications: sharedMock.useAppNotifications,
    useMarkAppNotificationRead: sharedMock.useMarkAppNotificationRead
  };
});

describe('NotificationsPage', () => {
  // Unmount before the jsdom environment tears down: Antd schedules async
  // render work that otherwise fires after teardown ("window is not defined").
  afterEach(() => cleanup());

  beforeEach(() => {
    sharedMock.useAuth.mockReturnValue({ status: 'authenticated' });
    sharedMock.useMarkAppNotificationRead.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({})
    });
    sharedMock.useAppNotifications.mockReturnValue({
      data: {
        data: [
          {
            id: 'notification-1',
            tenantId: 'tenant-a',
            userId: 'user-a',
            title: '协作已完成',
            body: '采购分析报告已生成。',
            level: 'success',
            actionLabel: '',
            actionRoute: '',
            readAt: null,
            createdAt: '2026-08-23T10:00:00.000Z',
            updatedAt: '2026-08-23T10:00:00.000Z'
          }
        ],
        unreadCount: 1
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn()
    });
  });

  it('renders recent notifications on the standalone user page', () => {
    render(
      <MemoryRouter>
        <AntdApp>
          <NotificationsPage />
        </AntdApp>
      </MemoryRouter>
    );

    expect(screen.getByRole('main', { name: '通知中心' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '通知中心' })).toBeTruthy();
    expect(screen.getByText('协作已完成')).toBeTruthy();
    expect(screen.getByText('采购分析报告已生成。')).toBeTruthy();
  });

  it('opens a translated invite independently of read-state writes and without any legacy join', async () => {
    const markRead = vi.fn().mockResolvedValue({});
    sharedMock.useMarkAppNotificationRead.mockReturnValue({ mutateAsync: markRead });
    sharedMock.useAppNotifications.mockReturnValue({
      data: {
        data: [
          {
            id: 'invite-1',
            tenantId: 'tenant-a',
            userId: 'user-a',
            title: '协作邀请',
            body: '你被邀请加入协作「周会」。',
            level: 'info',
            actionLabel: '加入',
            actionRoute: '/?cid=collaboration-1',
            readAt: null,
            createdAt: '2026-08-29T10:00:00.000Z',
            updatedAt: '2026-08-29T10:00:00.000Z'
          }
        ],
        unreadCount: 1
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn()
    });
    // The retired aggregate's join never minted a membership — the action must
    // go nowhere near it. Membership state lives in the session roster the
    // route lands on.
    const join = vi.spyOn(collaborationsApi, 'joinCollaborator').mockResolvedValue({} as never);

    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <AntdApp>
          <Routes>
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/*" element={<div>landing</div>} />
          </Routes>
        </AntdApp>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: '加入' }));
    await waitFor(() => expect(screen.getByText('landing')).toBeTruthy());
    expect(markRead).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
  });
  it('keeps loaded notifications visible during refresh and offers retry on failure', () => {
    const state = sharedMock.useAppNotifications();
    state.isFetching = true;
    const view = render(
      <MemoryRouter>
        <AntdApp>
          <NotificationsPage />
        </AntdApp>
      </MemoryRouter>
    );
    expect(screen.getByText('采购分析报告已生成。')).toBeTruthy();
    state.isFetching = false;
    state.error = new Error('offline');
    view.rerender(
      <MemoryRouter>
        <AntdApp>
          <NotificationsPage />
        </AntdApp>
      </MemoryRouter>
    );
    expect(screen.getByText('采购分析报告已生成。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(state.refetch).toHaveBeenCalledOnce();
  });

  it('keeps a failed action available and locks duplicate attempts until retry', async () => {
    let reject!: (error: Error) => void;
    const markRead = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          })
      )
      .mockResolvedValue({});
    sharedMock.useMarkAppNotificationRead.mockReturnValue({ mutateAsync: markRead });
    const state = sharedMock.useAppNotifications();
    Object.assign(state.data.data[0], { actionLabel: '打开', actionRoute: '/destination' });
    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <AntdApp>
          <Routes>
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/destination" element={<div>destination</div>} />
          </Routes>
        </AntdApp>
      </MemoryRouter>
    );
    const button = screen.getByRole('button', { name: '标记已读' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(markRead).toHaveBeenCalledOnce();
    reject(new Error('offline'));
    await screen.findByRole('alert');
    expect(screen.queryByText('destination')).toBeNull();
    await waitFor(() => expect(button.getAttribute('aria-busy')).not.toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: '打开' }));
    await screen.findByText('destination');
    expect(markRead).toHaveBeenCalledTimes(1);
  });
  it('marks notifications without actions and keeps their content visible', async () => {
    const markRead = vi.fn().mockResolvedValue({
      id: 'notification-1',
      readAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z'
    });
    sharedMock.useMarkAppNotificationRead.mockReturnValue({ mutateAsync: markRead });
    render(
      <MemoryRouter>
        <AntdApp>
          <NotificationsPage />
        </AntdApp>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: '标记已读' }));
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('notification-1'));
    expect(screen.getByText('采购分析报告已生成。')).toBeTruthy();
  });
  it.each(['https://example.com', '//example.com', '/\\example.com', 'javascript:alert(1)'])(
    'does not offer unsafe action route %s',
    (actionRoute) => {
      Object.assign(sharedMock.useAppNotifications().data.data[0], {
        actionLabel: '打开',
        actionRoute
      });
      render(
        <MemoryRouter>
          <AntdApp>
            <NotificationsPage />
          </AntdApp>
        </MemoryRouter>
      );
      expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
      expect(screen.getByRole('button', { name: '标记已读' })).toBeTruthy();
    }
  );
});
