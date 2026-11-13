import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MemoryPage from './MemoryPage';

const api = vi.hoisted(() => ({ scopes: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock('@keeco/plugins/builtin/memory/client/api/scopedMemory', () => ({ scopedMemoryApi: api }));
vi.mock('@keeco/shared/auth/useSignedIn', () => ({ useSignedIn: () => true }));

const kinds = ['personal', 'global', 'team', 'agent', 'project'] as const;
const kindLabels = {
  personal: '个人记忆',
  global: '全局记忆',
  team: '团队记忆',
  agent: '智能体记忆',
  project: '项目记忆'
} as const;

function page(section = 'personal', scope = '') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter
        initialEntries={['/memory/personal?section=' + section + (scope ? '&scope=' + scope : '')]}
      >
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
  '%s lists one Markdown document as rows and keeps the single editor',
  async (kind) => {
    page(kind);
    fireEvent.click(await screen.findByRole('button', { name: '查看全文' }));
    await screen.findByRole('heading', { name: '正文' });
    expect(api.read).toHaveBeenCalledWith(
      { kind, id: kind + '-scope' },
      { signal: expect.any(AbortSignal) }
    );
    expect(screen.getByRole('heading', { name: kindLabels[kind] })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: '记忆范围' })).toBeTruthy();
    expect(screen.getByText('最近更新')).toBeTruthy();
    expect(screen.getByText('状态')).toBeTruthy();
    expect(screen.getAllByText('先写结论').length).toBeGreaterThan(0);
    expect(screen.getByText('已记录')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加记忆' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '记忆标题' })).toBeNull();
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
        expectedRevision: 3,
        scope: { kind, id: kind + '-scope' },
        memory: { text: '# 正文\n\n更新同一份 Markdown' },
        enabled: true,
        private: false
      })
    );
  }
);
it('shows an empty table and the add action when the document has no text', async () => {
  api.read.mockResolvedValue({
    memory: { text: '' },
    revision: 1,
    enabled: true,
    private: false,
    updatedAt: null
  });
  page();
  expect(await screen.findByRole('button', { name: '添加记忆' })).toBeTruthy();
  expect(screen.queryByRole('list', { name: '文件列表' })).toBeNull();
  expect(screen.getByRole('button', { name: '添加记忆' })).toBeTruthy();
});
it('keeps the document out of the listing and opens it without losing the search', async () => {
  page();
  await screen.findByRole('button', { name: '先写结论' });
  expect(screen.queryByRole('heading', { name: '正文' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索记忆' }), {
    target: { value: '不存在的词' }
  });
  expect(await screen.findByText('没有匹配的记忆')).toBeTruthy();
  expect(screen.queryByText('先写结论')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全文' }));
  expect(await screen.findByRole('heading', { name: '正文' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回记忆列表' }));
  expect(screen.queryByRole('heading', { name: '正文' })).toBeNull();
  expect((screen.getByRole('searchbox', { name: '搜索记忆' }) as HTMLInputElement).value).toBe(
    '不存在的词'
  );
});
it('retains a draft on failure and sends the revision that the user edited', async () => {
  api.save.mockRejectedValue(new Error('保存失败'));
  page();
  fireEvent.click(await screen.findByRole('button', { name: '查看全文' }));
  await screen.findByRole('heading', { name: '正文' });
  fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
  fireEvent.change(screen.getByLabelText('记忆正文'), { target: { value: '保留草稿' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('记忆正文') as HTMLTextAreaElement).value).toBe('保留草稿');
  expect(api.save.mock.calls[0]![0]).toHaveProperty('expectedRevision', 3);
});
it('explains an absent team without requiring organization membership', async () => {
  api.scopes.mockResolvedValue([
    { kind: 'personal', id: 'own', label: '个人记忆', writable: true }
  ]);
  page('team');
  expect(await screen.findByText('尚未加入团队')).toBeTruthy();
});
it('lets the user compare the latest revision and merge without losing a conflicting draft', async () => {
  api.save.mockRejectedValueOnce(new Error('版本冲突'));
  page();
  fireEvent.click(await screen.findByRole('button', { name: '查看全文' }));
  await screen.findByRole('heading', { name: '正文' });
  fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
  fireEvent.change(screen.getByLabelText('记忆正文'), { target: { value: '我的草稿' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await screen.findByRole('alert');
  api.read.mockResolvedValueOnce({
    memory: { text: '另一份修改' },
    revision: 4,
    enabled: true,
    private: false,
    updatedAt: null
  });
  fireEvent.click(screen.getByRole('button', { name: '对照最新版本' }));
  await screen.findByText('另一份修改');
  fireEvent.click(screen.getByRole('button', { name: '基于最新版本继续编辑' }));
  expect((screen.getByLabelText('记忆正文') as HTMLTextAreaElement).value).toBe('我的草稿');
  fireEvent.change(screen.getByLabelText('记忆正文'), {
    target: { value: '另一份修改\n我的草稿' }
  });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(api.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: 4, memory: { text: '另一份修改\n我的草稿' } })
    )
  );
});
it('restores the selected resource from the URL after remounting the page', async () => {
  api.scopes.mockResolvedValue([
    { kind: 'project', id: 'first', label: '项目甲', writable: true },
    { kind: 'project', id: 'second', label: '项目乙', writable: true }
  ]);
  const view = page('project');
  fireEvent.click(await screen.findByRole('button', { name: '查看全文' }));
  await screen.findByRole('heading', { name: '正文' });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '所属项目' }));
  fireEvent.click(await screen.findByText('项目乙'));
  await waitFor(() =>
    expect(api.read).toHaveBeenLastCalledWith(
      { kind: 'project', id: 'second' },
      { signal: expect.any(AbortSignal) }
    )
  );
  view.unmount();
  api.read.mockClear();
  page('project', 'second');
  fireEvent.click(await screen.findByRole('button', { name: '查看全文' }));
  await screen.findByRole('heading', { name: '正文' });
  expect(api.read).toHaveBeenCalledWith(
    { kind: 'project', id: 'second' },
    { signal: expect.any(AbortSignal) }
  );
  expect(api.read).not.toHaveBeenCalledWith({ kind: 'project', id: 'first' }, expect.anything());
});
