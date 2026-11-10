import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PlatformHomeStatus } from './PlatformHomeStatus';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps ledger coverage visible while service access is denied and retries only the failed read', async () => {
  let serviceAccess = true;
  const reads: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input), location.origin);
    reads.push(url);
    switch (url.pathname) {
      case '/api/center/v1/usage/statistics':
        return Response.json({
          scope: 'platform',
          totals: { requestCount: 0 },
          meta: { hasMissingEvents: true }
        });
      case '/api/center/v1/ops/service-monitor':
        return serviceAccess
          ? Response.json({ services: [{ status: 'ok' }, { status: 'error' }] })
          : Response.json({ error: { code: 'forbidden' } }, { status: 403 });
      default:
        throw new Error(url.pathname);
    }
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <PlatformHomeStatus />
    </QueryClientProvider>
  );
  await screen.findByText('当前节点 1/2 项服务采集正常');
  const platformUsage = await screen.findByText('近 24 小时平台调用 0 次（部分用量待归集）');
  serviceAccess = false;
  await act(() => client.invalidateQueries({ queryKey: ['platform', 'ops', 'service-monitor'] }));
  await screen.findByText('无权查看节点运行状态');
  expect(screen.queryByText('当前节点 1/2 项服务采集正常')).toBeNull();
  expect(platformUsage.isConnected).toBe(true);
  serviceAccess = true;
  fireEvent.click(screen.getByRole('button', { name: /重试/ }));
  await screen.findByText('当前节点 1/2 项服务采集正常');
  expect(screen.queryByRole('button', { name: /重试/ })).toBeNull();
  const usageReads = reads.filter((url) => url.pathname.endsWith('/usage/statistics'));
  expect(usageReads).toHaveLength(1);
  expect(usageReads[0]?.searchParams.get('days')).toBe('1');
  expect(usageReads[0]?.searchParams.get('sections')).toBe('totals');
});
