import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { apiGet } from '@keeco/shared/api/client';
import { usePluginUpdates } from './usePluginUpdates';

const auth = vi.hoisted(() => ({
  user: { kind: 'local-owner', ownerId: 'owner-a' },
  status: 'authenticated'
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => auth }));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: vi.fn() }));

it('retains the last known update notice on failure and isolates another owner', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(apiGet).mockResolvedValue({ packageKeys: ['my-plugin'] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(({ visible }) => ({ ...usePluginUpdates(visible) }), {
    initialProps: { visible: false },
    wrapper
  });
  expect(apiGet).not.toHaveBeenCalled();
  hook.rerender({ visible: true });
  await waitFor(() => expect(hook.result.current.data?.packageKeys).toEqual(['my-plugin']));
  expect(apiGet).toHaveBeenCalledWith(
    '/api/v1/standard-plugins/updates',
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
  vi.mocked(apiGet).mockRejectedValue(new Error('store offline'));
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  expect(hook.result.current.data?.packageKeys).toEqual(['my-plugin']);
  auth.user.ownerId = 'owner-b';
  hook.rerender({ visible: true });
  expect(hook.result.current.data).toBeUndefined();
  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  hook.unmount();
  client.clear();
  auth.user.ownerId = 'owner-a';
});
