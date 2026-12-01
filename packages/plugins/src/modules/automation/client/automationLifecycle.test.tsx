import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryKeys } from '@keeco/shared/hooks/queryKeys';
import { automationApi, type AutomationTask } from '@keeco/plugins/automation/client/api';
import {
  useAutomationTasks,
  useDeleteAutomationTask
} from '@keeco/plugins/automation/client/hooks';

const lifetime = vi.hoisted(() => ({ signal: undefined as AbortSignal | undefined }));
vi.mock('@keeco/shared/pluginUI', () => ({ useSurfaceSignal: () => lifetime.signal }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  lifetime.signal = undefined;
});

it('refreshes the retained task list once the returning surface has a live signal', async () => {
  lifetime.signal = AbortSignal.abort();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const cached: AutomationTask[] = [];
  client.setQueryData(queryKeys.automation.tasks(), cached, { updatedAt: 0 });
  const read = vi.spyOn(automationApi, 'listTasks').mockImplementation(async (_, options) => {
    options?.signal?.throwIfAborted();
    return [];
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(() => useAutomationTasks(), { wrapper });
  expect(read).not.toHaveBeenCalled();
  expect(result.current.data).toBe(cached);

  lifetime.signal = new AbortController().signal;
  rerender();
  await waitFor(() => expect(result.current.isFetchedAfterMount).toBe(true));
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  expect(result.current.isSuccess).toBe(true);
  unmount();
  client.clear();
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
