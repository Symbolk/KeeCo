import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { useAppStoreUpdates } from './useAppStoreUpdates';

const auth = vi.hoisted(() => ({
  user: { kind: 'local-owner', ownerId: 'owner-a' },
  status: 'authenticated'
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => auth }));
vi.mock('@keeco/shared/api/appStore', () => ({ appStoreApi: { updates: vi.fn() } }));

it('retains the last known update notice on failure and isolates another owner', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(appStoreApi.updates).mockResolvedValue({ itemIds: ['published-app'] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => ({ ...useAppStoreUpdates() }), { wrapper });
  await waitFor(() => expect(hook.result.current.data?.itemIds).toEqual(['published-app']));
  vi.mocked(appStoreApi.updates).mockRejectedValue(new Error('store offline'));
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  expect(hook.result.current.data?.itemIds).toEqual(['published-app']);
  auth.user.ownerId = 'owner-b';
  hook.rerender();
  expect(hook.result.current.data).toBeUndefined();
  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  hook.unmount();
  client.clear();
  auth.user.ownerId = 'owner-a';
});
