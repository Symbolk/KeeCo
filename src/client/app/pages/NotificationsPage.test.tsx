import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collaborationsApi } from '@tlaic/shared/api';
import NotificationsPage from './NotificationsPage';

const sharedMock = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useAppNotifications: vi.fn(),
  useMarkAppNotificationRead: vi.fn()
}));

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return { ...actual, useAuth: sharedMock.useAuth };
});

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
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
    expect(screen.getByText('1 条最近通知')).toBeTruthy();
    expect(screen.getByText('协作已完成')).toBeTruthy();
    expect(screen.getByText('采购分析报告已生成。')).toBeTruthy();
  });

  it('marks a translated invite read and navigates without any legacy join', async () => {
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
    expect(markRead).toHaveBeenCalledWith('invite-1');
    expect(join).not.toHaveBeenCalled();
  });
});
