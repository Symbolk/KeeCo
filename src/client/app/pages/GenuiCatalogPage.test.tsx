import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import GenuiCatalogPage from './GenuiCatalogPage';

vi.mock('../genui/api', () => ({
  getGenuiCatalog: async () => ({
    items: [
      {
        protocol: 'baidu.search',
        version: '1.0.0',
        title: '百度一下',
        description: '搜索卡片',
        source: 'KeeCo',
        tags: ['搜索'],
        interaction: 'external-navigation',
        inputSchema: {},
        example: { data: { query: '生成式 UI' } }
      },
      {
        protocol: 'permission.request',
        version: '1.0.0',
        title: '授权确认',
        description: '真实待授权操作',
        source: 'KeeCo',
        tags: ['授权'],
        generation: 'host-only',
        interaction: 'session-action',
        inputSchema: {},
        example: { data: {} }
      }
    ]
  })
}));
afterEach(cleanup);
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {JSON.stringify({ path: location.pathname, state: location.state })}
    </output>
  );
}
function mount(path = '/market/genui') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <GenuiCatalogPage />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
it('opens a catalog row and starts a Session draft without sending or exposing tool instructions', async () => {
  mount();
  fireEvent.click(await screen.findByRole('link', { name: '查看百度一下' }));
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  const location = JSON.parse(screen.getByTestId('location').textContent!);
  expect(location.path).toBe('/session');
  expect(location.state.launchPrompt).toContain('百度');
  expect(location.state.launchPrompt).not.toContain('genui.publish');
});
it('does not offer model generation for real permission requests', async () => {
  mount('/market/genui?protocol=permission.request%401.0.0');
  expect(await screen.findByText('由待授权操作触发')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
});
