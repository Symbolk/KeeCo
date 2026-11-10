import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import ProfileConnectionsSection from './ProfileDeviceConnections';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({
  apiRequest: request,
  apiGet: request,
  apiCommand: request
}));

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
      <MemoryRouter>
        <ProfileConnectionsSection />
      </MemoryRouter>
    </QueryClientProvider>
  );
  expect(await screen.findByRole('region', { name: '设备连接' })).toBeTruthy();
  expect(await screen.findByText('连接暂时无法加载')).toBeTruthy();
  expect(screen.queryByText('账号认领')).toBeNull();
  expect(screen.queryByText('配对新设备')).toBeNull();
});

afterEach(cleanup);

it('leaves local enterprise services in the account page instead of device settings', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/account/connection') return { mode: 'local', connections: [] };
    if (path === '/api/v1/connections') return { connections: [] };
    if (path === '/api/v1/connectors') return { connectors: [] };
    throw Error('unavailable');
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <ProfileConnectionsSection />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await screen.findByRole('region', { name: '设备连接' });
  await import('@testing-library/react').then(({ waitFor }) =>
    waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/account/connection'))
  );
  expect(screen.queryByRole('region', { name: '服务连接' })).toBeNull();
  expect(screen.queryByRole('button', { name: '连接服务' })).toBeNull();
});
