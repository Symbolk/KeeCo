import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MemoryPage from './MemoryPage';

const api = vi.hoisted(() => ({ scopes: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock('../../../shared/api/scopedMemory', () => ({ scopedMemoryApi: api }));
const kinds = ['personal', 'global', 'team', 'agent', 'project'] as const;
function page(section = 'personal') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/memory/personal?section=' + section]}>
        <App>
          <MemoryPage />
        </App>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  api.scopes.mockResolvedValue(
    kinds.map((kind) => ({ kind, id: kind + '-scope', label: kind, writable: kind !== 'global' }))
  );
  api.read.mockResolvedValue({
    memory: { text: '# 正文\n\n先写结论' },
    revision: 3,
    enabled: true,
    private: false,
    updatedAt: '2026-10-11T00:00:00Z'
  });
  api.save.mockResolvedValue({ revision: 4, replayed: false });
});
it.each(kinds)(
  '%s uses one Markdown document with no title, named entries or add action',
  async (kind) => {
    page(kind);
    await screen.findByRole('heading', { name: '正文' });
    expect(api.read).toHaveBeenCalledWith({ kind, id: kind + '-scope' });
    expect(screen.queryByRole('button', { name: '添加记忆' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '记忆标题' })).toBeNull();
    const navigation = screen.getByRole('navigation', { name: '记忆分类' });
    for (const name of ['全局记忆', '团队记忆', '个人记忆', '智能体记忆', '项目记忆'])
      expect(within(navigation).getByRole('button', { name })).toBeTruthy();
    const edit = screen.getByRole('button', { name: '编辑记忆' }) as HTMLButtonElement;
    if (kind === 'global') {
      expect(edit.disabled).toBe(true);
      return;
    }
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText('记忆正文'), {
      target: { value: '# 正文\n\n更新同一份 Markdown' }
    });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        commandId: expect.any(String),
        scope: { kind, id: kind + '-scope' },
        memory: { text: '# 正文\n\n更新同一份 Markdown' },
        enabled: true,
        private: false
      })
    );
  }
);
it('retains a draft on failure and never requires a memory revision to save', async () => {
  api.save.mockRejectedValue(new Error('保存失败'));
  page();
  await screen.findByRole('heading', { name: '正文' });
  fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
  fireEvent.change(screen.getByLabelText('记忆正文'), { target: { value: '保留草稿' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('记忆正文') as HTMLTextAreaElement).value).toBe('保留草稿');
  expect(api.save.mock.calls[0]![0]).not.toHaveProperty('expectedRevision');
});
it('explains an absent team without requiring organization membership', async () => {
  api.scopes.mockResolvedValue([
    { kind: 'personal', id: 'own', label: '个人记忆', writable: true }
  ]);
  page('team');
  expect(await screen.findByText('尚未加入团队')).toBeTruthy();
});
