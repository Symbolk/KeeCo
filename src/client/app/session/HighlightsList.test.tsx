import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../shared/api/highlights', async (original) => ({
  ...(await original<typeof import('../../shared/api/highlights')>()),
  listProjectHighlights: mocks.list
}));
import { HighlightsList } from './HighlightsList';
let client: QueryClient;
beforeEach(() => {
  mocks.list.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});
const mount = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HighlightsList scope={{ kind: 'project', id: 'server-project' }} />
      </MemoryRouter>
    </QueryClientProvider>
  );
it('replaces type and status dropdowns with accessible text tabs and preserves recovery filters', async () => {
  mocks.list.mockResolvedValue({ highlights: [], total: 0, nextCursor: null });
  mount();
  await screen.findByText('还没有项目收藏');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText('全部类型')).toBeNull();
  expect(screen.queryByText('当前收藏')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '已隐藏' }));
  await screen.findByText('暂无匹配的收藏');
  expect(mocks.list).toHaveBeenLastCalledWith(
    'server-project',
    expect.objectContaining({ hidden: 'hidden', status: 'active' })
  );
  fireEvent.click(screen.getByRole('tab', { name: '已取消' }));
  await screen.findByText('暂无匹配的收藏');
  expect(mocks.list).toHaveBeenLastCalledWith(
    'server-project',
    expect.objectContaining({ hidden: 'all', status: 'dismissed' })
  );
});
it('does not present a failed request as an empty collection and retries successfully', async () => {
  mocks.list
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue({ highlights: [], total: 0, nextCursor: null });
  mount();
  await screen.findByRole('alert');
  expect(screen.queryByText('0 条')).toBeNull();
  expect(screen.queryByText(/暂无匹配的收藏/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('还没有项目收藏');
  expect(screen.getByText('0 条')).toBeTruthy();
});
it('keeps origin and source search filters after simplifying the toolbar', async () => {
  mocks.list.mockResolvedValue({ highlights: [], total: 0, nextCursor: null });
  mount();
  await screen.findByText('还没有项目收藏');
  fireEvent.click(screen.getByRole('button', { name: '系统发现' }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索收藏夹' }), {
    target: { value: '  原文内容  ' }
  });
  await waitFor(() =>
    expect(mocks.list).toHaveBeenLastCalledWith(
      'server-project',
      expect.objectContaining({ origin: 'system', q: '原文内容' })
    )
  );
});
