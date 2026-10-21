import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { ConnectedEnterpriseCards } from './ConnectedEnterpriseCards';
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));
const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ConnectedEnterpriseCards
        connection={{
          id: 'connection',
          accountId: 'person',
          deviceId: 'device',
          baseUrl: 'https://example.test',
          state: 'connected',
          availability: 'available',
          enterprises: [{ id: 'enterprise', name: '测试企业' }]
        }}
      />
    </QueryClientProvider>
  );
it('shows inline enterprise resources and service billing links without billing requests', async () => {
  request.mockImplementation(async (path) =>
    path.endsWith('/summary')
      ? {
          enterprises: [
            {
              tenantId: 'enterprise',
              tenantName: '测试企业',
              kind: 'organization',
              status: 'not_configured',
              usage: [{ currency: 'CNY', tokens: '105', cost: '0.0025', calls: '1' }]
            }
          ]
        }
      : {
          models: [
            {
              id: 'model',
              name: '授权模型',
              providerName: '提供方',
              source: { id: 'enterprise', name: '测试企业', kind: 'organization' }
            }
          ],
          agents: []
        }
  );
  mount();
  expect(await screen.findByText('1 个模型 · 0 个智能体')).toBeTruthy();
  expect(screen.queryByText('未设置企业额度')).toBeNull();
  expect(request.mock.calls.some(([path]) => path.endsWith('/summary'))).toBe(false);
  expect(await screen.findByText('授权模型')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: '在企业服务查看测试企业的 Token 用量' }).getAttribute('href')
  ).toBe('https://example.test/profile/token');
  expect(
    screen.getByRole('link', { name: '在企业服务查看测试企业的费用账单' }).getAttribute('href')
  ).toBe('https://example.test/profile/billing');
  fireEvent.click(screen.getByRole('button', { name: '智能体0' }));
  expect(screen.getByText('暂无获授权的智能体')).toBeTruthy();
});
it('does not invent an empty balance when remote reads fail', async () => {
  request.mockRejectedValue(Error('offline'));
  mount();
  expect(await screen.findByText('资源暂不可用')).toBeTruthy();
  expect(screen.queryByText('本月暂无已完成的企业资源调用')).toBeNull();
});

it('removes cached grants after a failed refresh', async () => {
  request.mockResolvedValue({
    models: [
      {
        id: 'model',
        name: '已撤回前的模型',
        source: { id: 'enterprise', name: '测试企业', kind: 'organization' }
      }
    ],
    agents: []
  });
  mount();
  expect(await screen.findByText('已撤回前的模型')).toBeTruthy();
  request.mockRejectedValue(Error('authorization unavailable'));
  fireEvent.click(screen.getByRole('button', { name: '刷新测试企业资源' }));
  await waitFor(() => expect(screen.queryByText('已撤回前的模型')).toBeNull());
  expect(screen.getByText('授权资源暂时无法读取')).toBeTruthy();
});
