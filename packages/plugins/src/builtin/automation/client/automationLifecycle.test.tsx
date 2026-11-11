import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { automationApi } from '@keeco/plugins/builtin/automation/client/api';
import { useDeleteAutomationTask } from '@keeco/plugins/builtin/automation/client/hooks';

const lifetime = vi.hoisted(() => ({ signal: undefined as AbortSignal | undefined }));
vi.mock('@keeco/shared/pluginUI', () => ({ useSurfaceSignal: () => lifetime.signal }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  lifetime.signal = undefined;
});

it('does not navigate after unloading while a completed write refreshes the cache', async () => {
  const controller = new AbortController();
  lifetime.signal = controller.signal;
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  let release!: () => void;
  const invalidate = vi.spyOn(client, 'invalidateQueries').mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const remove = vi
    .spyOn(automationApi, 'deleteTask')
    .mockResolvedValue({ deleted: true, id: 'existing' });
  const onSuccess = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useDeleteAutomationTask({ onSuccess }), { wrapper });
  act(() => result.current.mutate('existing'));
  await waitFor(() => expect(invalidate).toHaveBeenCalled());
  expect(remove).toHaveBeenCalledWith('existing', { signal: controller.signal });
  controller.abort();
  await act(async () => release());
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(onSuccess).not.toHaveBeenCalled();
  client.clear();
});
