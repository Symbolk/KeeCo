import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import ProfileConnectionsSection from './ProfileConnectionsSection';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));

it('keeps local sources usable when unified identity is unavailable without legacy merge or pairing forms', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/connections') return { connections: [] };
    if (path === '/api/v1/connectors') return { connectors: [] };
    throw Error('unavailable');
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProfileConnectionsSection />
    </QueryClientProvider>
  );
  expect(await screen.findByText('本机（当前设备）')).toBeTruthy();
  expect(await screen.findByText('账号连接状态暂不可用')).toBeTruthy();
  expect(screen.queryByText('账号认领')).toBeNull();
  expect(screen.queryByText('配对新设备')).toBeNull();
});
