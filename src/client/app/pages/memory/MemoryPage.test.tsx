import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MemoryPage from './MemoryPage';

const api = vi.hoisted(() => ({ scopes: vi.fn(), list: vi.fn(), save: vi.fn(), forget: vi.fn() }));
vi.mock('../../../shared/api/scopedMemory', () => ({ scopedMemoryApi: api }));
const projectApi = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock('../../../shared/api/projectMemory', () => ({ projectMemoryApi: projectApi }));
const scope = { kind: 'personal', id: 'account', label: '个人记忆', writable: true };
const record = {
  id: 'note',
  scope: { kind: 'personal', id: 'account' },
  title: '沟通偏好',
  body: '先写结论',
  revision: 3,
  enabled: true,
  private: false,
  deleted: false,
  createdAt: '2026-10-08T00:00:00Z',
  updatedAt: '2026-10-08T00:00:00Z'
};
function page(path = '/') {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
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
  api.scopes.mockResolvedValue([
    scope,
    { kind: 'global', id: 'public', label: '全局记忆', writable: false }
  ]);
  api.list.mockResolvedValue([record]);
  api.save.mockResolvedValue({ id: 'note', revision: 4, replayed: false });
  api.forget.mockResolvedValue({ id: 'note', revision: 4 });
});
describe('scoped memory application', () => {
  it('lets an independent person manage titled notes without joining a team or choosing a content type', async () => {
    page();
    await screen.findByRole('button', { name: '沟通偏好' });
    const navigation = screen.getByRole('navigation', { name: '记忆分类' });
    for (const name of ['全局记忆', '团队记忆', '个人记忆', '智能体记忆', '项目记忆'])
      expect(within(navigation).getByRole('button', { name })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '添加记忆' }));
    fireEvent.change(screen.getByRole('textbox', { name: '记忆标题' }), {
      target: { value: '工作背景' }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '记忆正文' }), {
      target: { value: '完整正文\n不拆分成偏好或经验' }
    });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: { kind: 'personal', id: 'account' },
          expectedRevision: 0,
          title: '工作背景',
          body: '完整正文\n不拆分成偏好或经验'
        })
      )
    );
    expect(screen.queryByText('请切换到已加入的团队后重试')).toBeNull();
  });
  it('opens a search result by its record ID', async () => {
    page('/memory/personal?itemId=note');
    expect(
      ((await screen.findByRole('textbox', { name: '记忆正文' })) as HTMLTextAreaElement).value
    ).toBe('先写结论');
  });
  it('edits the same record with CAS and retains the draft on a conflict', async () => {
    api.save.mockRejectedValue(new Error('记忆已发生变化，请刷新后重试。'));
    page();
    fireEvent.click(await screen.findByRole('button', { name: '沟通偏好' }));
    fireEvent.change(screen.getByRole('textbox', { name: '记忆正文' }), {
      target: { value: '先列风险' }
    });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'note', expectedRevision: 3, body: '先列风险' })
      )
    );
    expect(await screen.findByText('记忆已发生变化，请刷新后重试。')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '记忆正文' }) as HTMLTextAreaElement).value).toBe(
      '先列风险'
    );
  });
  it('forgets a record through the common command and clears its editor', async () => {
    page();
    fireEvent.click(await screen.findByRole('button', { name: '沟通偏好' }));
    fireEvent.click(screen.getByRole('button', { name: '删除记忆' }));
    api.list.mockResolvedValue([]);
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /删\s*除/ })
    );
    await waitFor(() =>
      expect(api.forget).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'note',
          expectedRevision: 3,
          scope: { kind: 'personal', id: 'account' }
        })
      )
    );
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '记忆正文' })).toBeNull());
  });
  it('keeps global publishing read-only for ordinary users and explains absent teams', async () => {
    page();
    await screen.findByRole('button', { name: '沟通偏好' });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '记忆分类' })).getByRole('button', {
        name: '全局记忆'
      })
    );
    expect((screen.getByRole('button', { name: '添加记忆' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '记忆分类' })).getByRole('button', {
        name: '团队记忆'
      })
    );
    expect(await screen.findByText('尚未加入团队，你仍可使用个人记忆。')).toBeTruthy();
  });
  it('shows the selected project as one Markdown document using the shared project editor', async () => {
    api.scopes.mockResolvedValue([
      scope,
      { kind: 'project', id: 'project-one', label: '个人产品发布', writable: true }
    ]);
    projectApi.read.mockResolvedValue({
      memory: { text: '## 工作约定\n\n保留草稿与附件' },
      revision: 2,
      enabled: true,
      updatedAt: '2026-10-10T00:00:00Z'
    });
    projectApi.save.mockResolvedValue({ revision: 3, replayed: false });
    page('/memory/personal?section=project');
    expect(await screen.findByRole('heading', { name: '工作约定' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: '所属项目' })).toBeTruthy();
    expect(api.list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '添加记忆' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '编辑记忆' }));
    fireEvent.change(screen.getByRole('textbox', { name: '记忆正文' }), {
      target: { value: '# 项目决策\n\n采用 Markdown 正文' }
    });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(projectApi.save).toHaveBeenCalledWith(
        'project-one',
        expect.objectContaining({
          expectedRevision: 2,
          memory: { text: '# 项目决策\n\n采用 Markdown 正文' }
        })
      )
    );
    expect(api.save).not.toHaveBeenCalled();
  });
  it('explains an empty project scope without offering an unrelated record form', async () => {
    page('/memory/personal?section=project');
    expect(await screen.findByText('创建项目后，可在这里管理项目记忆。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加记忆' })).toBeNull();
  });
});
