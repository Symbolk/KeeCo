import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAppNotifications } from './index';
import { notificationsApi } from '../api';
const auth = vi.hoisted(() => ({
  user: { kind: 'account', accountId: 'first-account' } as {
    kind: string;
    accountId?: string;
    ownerId?: string;
  },
  status: 'authenticated'
}));
vi.mock('../auth/useCurrentUser', () => ({ useAuth: () => auth }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('does not render prior notification content when the active identity changes without clearing the QueryClient', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const fetch = vi
    .spyOn(notificationsApi, 'list')
    .mockResolvedValueOnce({
      data: [{ id: 'first-notice', title: 'private prior content' }] as never,
      unreadCount: 1
    })
    .mockImplementation(() => new Promise(() => {}));
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useAppNotifications(), { wrapper });
  await waitFor(() =>
    expect(view.result.current.data?.data[0]?.title).toBe('private prior content')
  );
  auth.user = { kind: 'account', accountId: 'second-account' };
  view.rerender();
  expect(view.result.current.data).toBeUndefined();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  auth.user = { kind: 'local-owner', ownerId: 'second-account' };
  view.rerender();
  expect(view.result.current.data).toBeUndefined();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  client.clear();
});
it('keeps a late previous-account response out of the active owner list and keys local data by owner rather than remote account', async () => {
  auth.user = { kind: 'account', accountId: 'slow-account' };
  let complete!: (value: { data: never[]; unreadCount: number }) => void;
  const list = vi
    .spyOn(notificationsApi, 'list')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        })
    )
    .mockResolvedValue({ data: [], unreadCount: 0 });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useAppNotifications(), { wrapper });
  await waitFor(() => expect(list).toHaveBeenCalledOnce());
  auth.user = { kind: 'local-owner', ownerId: 'device-owner', accountId: 'remote-first' };
  view.rerender();
  await waitFor(() => expect(view.result.current.data?.unreadCount).toBe(0));
  await act(async () => {
    complete({ data: [], unreadCount: 7 });
  });
  expect(view.result.current.data?.unreadCount).toBe(0);
  auth.user = { ...auth.user, accountId: 'remote-second' };
  view.rerender();
  expect(view.result.current.data?.unreadCount).toBe(0);
  expect(list).toHaveBeenCalledTimes(2);
  auth.status = 'unauthenticated';
  auth.user = { kind: 'account' };
  view.rerender();
  expect(view.result.current.data).toBeUndefined();
  client.clear();
  auth.status = 'authenticated';
});
