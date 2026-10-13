import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { useUserDefaultModel } from './useUserDefaultModel';
import { apiQuery, apiUpdate } from '../api/client';
const identity = vi.hoisted(() => ({ accountId: 'account-one' }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: identity.accountId }, status: 'authenticated' })
}));
vi.mock('../api/client', () => ({ apiQuery: vi.fn(), apiUpdate: vi.fn() }));
beforeEach(() => {
  vi.resetAllMocks();
  identity.accountId = 'account-one';
});
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}
const selected = {
  defaultModelId: 'model-one',
  effectiveModelId: 'model-one',
  displayName: 'One',
  available: true
};
it('shares confirmed defaults between settings and composers and retains the saved value on failure', async () => {
  vi.mocked(apiQuery).mockResolvedValue(selected);
  const { wrapper } = setup();
  const settings = renderHook(useUserDefaultModel, { wrapper });
  const composer = renderHook(useUserDefaultModel, { wrapper });
  await waitFor(() => expect(composer.result.current.label).toBe('One · 默认'));
  const updated = {
    ...selected,
    defaultModelId: 'model-two',
    effectiveModelId: 'model-two',
    displayName: 'Two'
  };
  vi.mocked(apiUpdate).mockImplementation(async () => {
    vi.mocked(apiQuery).mockResolvedValue(updated);
    return updated;
  });
  await act(() => settings.result.current.save.mutateAsync('model-two'));
  await waitFor(() => expect(composer.result.current.label).toBe('Two · 默认'));
  vi.mocked(apiUpdate).mockRejectedValue(new Error('offline'));
  await act(async () => {
    await settings.result.current.save.mutateAsync('bad').catch(() => {});
  });
  await waitFor(() => expect(composer.result.current.data?.defaultModelId).toBe('model-two'));
  await waitFor(() => expect(settings.result.current.save.isError).toBe(true));
});
it('does not expose the previous account default while the next account loads', async () => {
  vi.mocked(apiQuery)
    .mockResolvedValueOnce(selected)
    .mockImplementation(() => new Promise(() => {}));
  const { wrapper } = setup();
  const hook = renderHook(useUserDefaultModel, { wrapper });
  await waitFor(() => expect(hook.result.current.data).toEqual(selected));
  identity.accountId = 'account-two';
  hook.rerender();
  expect(hook.result.current.data).toBeUndefined();
  expect(hook.result.current.label).not.toContain('One');
});
