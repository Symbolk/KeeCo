import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConnectedResources } from './ConnectedResources';

// Read-only catalog fixtures. Any execution or model request fails this test.
const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));
beforeEach(() => {
  request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/account/connection')
      return {
        mode: 'local',
        connections: [
          {
            id: 'connection',
            state: 'connected',
            availability: 'available'
          }
        ]
      };
    if (path === '/api/v1/account/resources/catalog')
      return {
        models: [],
        agents: [
          {
            id: 'alpha',
            name: '分析助手',
            source: { id: 'source', name: '示例企业', kind: 'organization' }
          },
          {
            id: 'beta',
            name: '写作助手',
            source: { id: 'source', name: '示例企业', kind: 'organization' }
          }
        ]
      };
    throw new Error(`Unexpected non-catalog request: ${path}`);
  });
});
afterEach(() => {
  cleanup();
  request.mockReset();
});
function setup(keyword = '', active = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (value: string, enabled: boolean) => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <ConnectedResources kind="agents" keyword={value} active={enabled} />
      </QueryClientProvider>
    </ConfigProvider>
  );
  const result = render(tree(keyword, active));
  return (value: string, enabled = true) => result.rerender(tree(value, enabled));
}
it('uses the parent search for authorized agents without a second search box', async () => {
  const update = setup('分析');
  await screen.findByRole('link', { name: /分析助手/ });
  expect(screen.queryByRole('link', { name: /写作助手/ })).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  update('写作');
  await screen.findByRole('link', { name: /写作助手/ });
  expect(screen.queryByRole('link', { name: /分析助手/ })).toBeNull();
});
it('does not fetch hidden catalogs and preserves an unsent draft across view changes', async () => {
  const update = setup('', false);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/account/connection'));
  expect(request.mock.calls.some(([path]) => path.endsWith('/catalog'))).toBe(false);
  update('');
  fireEvent.click(await screen.findByRole('link', { name: /分析助手/ }));
  fireEvent.change(screen.getByLabelText('输入内容'), { target: { value: '尚未发送的内容' } });
  update('', false);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  update('');
  expect(((await screen.findByLabelText('输入内容')) as HTMLInputElement).value).toBe(
    '尚未发送的内容'
  );
  expect(
    request.mock.calls.every(([path]) => path.endsWith('/catalog') || path.endsWith('/connection'))
  ).toBe(true);
});
