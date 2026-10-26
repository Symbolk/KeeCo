import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import ProfileConnectionsSection from './ProfileConnectionsSection';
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
      <ProfileConnectionsSection />
    </QueryClientProvider>
  );
  expect(await screen.findByText('本机（当前设备）')).toBeTruthy();
  expect(await screen.findByText('账号连接状态暂不可用')).toBeTruthy();
  expect(screen.queryByText('账号认领')).toBeNull();
  expect(screen.queryByText('配对新设备')).toBeNull();
});

afterEach(cleanup);
it('keeps expired repository accounts visible and opens direct browser reauthorization', async () => {
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/connections')
      return {
        connections: [
          {
            kind: 'service',
            connectorId: 'gitee',
            connectionId: '019a15af-3605-7400-91ec-ffc8191cc668',
            ownerAccountId: '019a15af-3605-7401-91ec-ffc8191cc668',
            visibility: 'personal',
            status: 'expired',
            accountLabel: 'Gitee · owner',
            grantedOperations: ['repositories'],
            connectedAt: '2026-10-21T00:00:00Z',
            expiresAt: null
          }
        ]
      };
    if (path === '/api/v1/connectors')
      return { connectors: [{ connectorId: 'gitee', kind: 'service', title: 'Gitee' }] };
    if (path.endsWith('/authorization')) return { available: true, phase: 'idle' };
    throw Error('unavailable');
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProfileConnectionsSection />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  await screen.findByRole('button', { name: '重新授权 Gitee' });
  expect(screen.queryByLabelText('访问令牌')).toBeNull();
  expect(screen.queryByRole('button', { name: /查看已撤销/ })).toBeNull();
});
