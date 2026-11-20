import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppStoreSystemCalendarAccess } from './AppStoreSystemCalendarAccess';
import { pluginResourcesApi } from '@keeco/shared/api/pluginResources';
import { ApiError } from '@keeco/shared/api/errors';

vi.mock('@keeco/shared/api/pluginResources', () => ({
  pluginResourcesApi: { systemCalendar: vi.fn() }
}));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AppStoreSystemCalendarAccess
        installationId="installed-calendar"
        queryScope={['app-store', 'local-owner']}
        disabled={false}
      />
    </QueryClientProvider>
  );
}
it('reads OS status without prompting and requests access only from the explicit action', async () => {
  let granted = false;
  vi.mocked(pluginResourcesApi.systemCalendar).mockImplementation(async (_id, request) => {
    if (request.action === 'authorize') granted = true;
    return { permission: granted ? 'granted' : 'not-determined' };
  });
  mount();
  expect(pluginResourcesApi.systemCalendar).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '系统授权' }));
  fireEvent.click(await screen.findByRole('button', { name: '允许访问' }));
  await screen.findByText('已允许读取系统日历');
  expect(
    vi
      .mocked(pluginResourcesApi.systemCalendar)
      .mock.calls.filter(([, request]) => request.action === 'authorize')
  ).toHaveLength(1);
  expect(
    vi
      .mocked(pluginResourcesApi.systemCalendar)
      .mock.calls.every(([id]) => id === 'installed-calendar')
  ).toBe(true);
});
it('keeps policy refusal visible and rechecks revoked OS permission without another prompt', async () => {
  vi.mocked(pluginResourcesApi.systemCalendar).mockImplementation(async (_id, request) => {
    if (request.action === 'authorize') throw new ApiError(403, 'Forbidden');
    return { permission: 'not-determined' };
  });
  mount();
  fireEvent.click(screen.getByRole('button', { name: '系统授权' }));
  fireEvent.click(await screen.findByRole('button', { name: '允许访问' }));
  expect((await screen.findByRole('alert')).textContent).toContain('日程');
  vi.mocked(pluginResourcesApi.systemCalendar).mockResolvedValue({ permission: 'denied' });
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  await screen.findByText('系统日历访问已被拒绝，请在系统设置中允许后重新检查。');
  await waitFor(() => expect(screen.queryByRole('button', { name: '允许访问' })).toBeNull());
  expect(
    vi
      .mocked(pluginResourcesApi.systemCalendar)
      .mock.calls.filter(([, request]) => request.action === 'authorize')
  ).toHaveLength(1);
});
