import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MemoryWorkbenchPage from './MemoryWorkbenchPage';

const state = vi.hoisted(() => ({
  user: {
    id: 'F7qkCdATouw2',
    name: '张小明',
    email: 'xiaoming@example.com',
    roles: ['member'],
    tenantId: '7Qx4mN9pL2aZ' as string | undefined
  }
}));

const hooks = vi.hoisted(() => ({
  useSelfCoreMemory: vi.fn(),
  useUpdateSelfCoreMemory: vi.fn(),
  useMemoryItems: vi.fn(),
  useMemoryPluginHealth: vi.fn(),
  useImportMemories: vi.fn(),
  usePushMemories: vi.fn()
}));

vi.mock('@tlaic/shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/api')>();
  return {
    ...actual,
    beginActiveTenantScope: () => ({ release: vi.fn() })
  };
});

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return {
    ...actual,
    useCurrentUser: () => state.user
  };
});

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useSelfCoreMemory: hooks.useSelfCoreMemory,
    useUpdateSelfCoreMemory: hooks.useUpdateSelfCoreMemory,
    useMemoryItems: hooks.useMemoryItems,
    useMemoryPluginHealth: hooks.useMemoryPluginHealth,
    useImportMemories: hooks.useImportMemories,
    usePushMemories: hooks.usePushMemories
  };
});

vi.mock('./MemoryTimeline', () => ({
  default: ({ items }: { items: { id: string }[] }) => (
    <div>
      记忆时间轴 <output aria-label="已保存条数">{items.length}</output>
    </div>
  )
}));
vi.mock('./MemoryGraph', () => ({ default: () => <div>记忆图谱</div> }));
vi.mock('./MemorySessionsPanel', () => ({ default: () => <div>会话轨迹</div> }));
vi.mock('./MemoryPluginPanel', () => ({ default: () => <div>插件数据</div> }));

function renderPage(path = '/memory/personal') {
  return render(
    <AntdApp>
      <MemoryRouter initialEntries={[path]}>
        <MemoryWorkbenchPage />
      </MemoryRouter>
    </AntdApp>
  );
}

describe('MemoryWorkbenchPage', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    state.user.tenantId = '7Qx4mN9pL2aZ';
    hooks.useSelfCoreMemory.mockReturnValue({
      data: {
        user: {
          entityType: 'user',
          entityId: 'F7qkCdATouw2',
          label: '张小明',
          layer: 'user',
          text: '# 共享偏好\n\n回答保持简洁。',
          private: '# 私密偏好\n\n我不喜欢香菜。',
          revision: 7,
          canEditText: true,
          canViewPrivate: true,
          canEditPrivate: true,
          privateAvailableToAgents: true
        },
        teams: [
          {
            entityType: 'team',
            entityId: 'team-a',
            label: '研发团队',
            layer: 'team',
            text: '代码变更必须通过评审。',
            revision: 2,
            canEditText: false,
            canViewPrivate: false,
            canEditPrivate: false,
            privateAvailableToAgents: false
          }
        ],
        tenant: {
          entityType: 'tenant',
          entityId: '7Qx4mN9pL2aZ',
          label: '同敏工作空间',
          layer: 'tenant',
          text: '遵循安全与合规要求。',
          revision: 3,
          canEditText: false,
          canViewPrivate: false,
          canEditPrivate: false,
          privateAvailableToAgents: false
        }
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn()
    });
    hooks.useUpdateSelfCoreMemory.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false
    });
    hooks.useMemoryItems.mockReturnValue({
      data: { items: [] },
      isLoading: false,
      isSuccess: true
    });
    hooks.useMemoryPluginHealth.mockReturnValue({ data: undefined });
    hooks.useImportMemories.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false
    });
    hooks.usePushMemories.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('opens the memory section carried from the desktop and retains its sidebar', async () => {
    renderPage('/memory/personal?section=private');
    expect(screen.getByRole('heading', { name: '隐私记忆' })).toBeTruthy();
    expect(await screen.findByText('我不喜欢香菜。')).toBeTruthy();
    const sidebar = screen.getByRole('navigation', { name: '记忆分类' });
    fireEvent.click(screen.getByRole('button', { name: '所属团队记忆' }));
    expect(screen.getByRole('navigation', { name: '记忆分类' })).toBe(sidebar);
    expect(screen.getByRole('heading', { name: '所属团队记忆' })).toBeTruthy();
  });
  it('shows the account name without exposing internal user or tenant identifiers', () => {
    const { container } = renderPage();

    expect(screen.getByRole('heading', { name: '个人公开记忆' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    expect(screen.getByText('当前账号：张小明')).toBeTruthy();
    expect(container.textContent).not.toContain('F7qkCdATouw2');
    expect(container.textContent).not.toContain('7Qx4mN9pL2aZ');
    expect(container.textContent).not.toContain('UserID');
    expect(container.textContent).not.toContain('Tenant');
  });

  it('switches four memory tabs and keeps inherited layers read-only', async () => {
    renderPage();

    expect(screen.getByRole('heading', { name: '个人公开记忆' })).toBeTruthy();
    expect(
      screen.getByRole('navigation', { name: '记忆分类' }).querySelectorAll('button')
    ).toHaveLength(5);
    expect(await screen.findByText('回答保持简洁。')).toBeTruthy();
    expect(screen.queryByText('我不喜欢香菜。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '隐私记忆' }));
    expect(await screen.findByText('我不喜欢香菜。')).toBeTruthy();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '所属团队记忆' }));
    expect(await screen.findByText('代码变更必须通过评审。')).toBeTruthy();
    expect(screen.getByText('只读')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '全局记忆' }));
    expect(await screen.findByText('遵循安全与合规要求。')).toBeTruthy();
    expect(screen.getByText('只读')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('heading', { name: '导入与浏览' })).toBeNull();
  });

  it('switches between the core-memory view and the import workbench', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    expect(screen.getByRole('heading', { name: '导入与浏览' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '导入目录' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '个人公开记忆' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '返回核心记忆' }));
    expect(screen.getByRole('heading', { name: '个人公开记忆' })).toBeTruthy();
  });

  it('manually saves private memory with the current shared revision', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      entityType: 'user',
      entityId: 'F7qkCdATouw2',
      label: '张小明',
      layer: 'user',
      text: '# 共享偏好\n\n回答保持简洁。',
      private: '新的私密偏好\n',
      revision: 8,
      canEditText: true,
      canViewPrivate: true,
      canEditPrivate: true,
      privateAvailableToAgents: true
    });
    hooks.useUpdateSelfCoreMemory.mockReturnValue({ mutateAsync, isPending: false });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '隐私记忆' }));

    const editor = await screen.findByRole('textbox', { name: '隐私记忆正文' });
    fireEvent.click(editor);
    editor.innerHTML = '<p>新的私密偏好</p>';
    fireEvent.input(editor);
    fireEvent.blur(editor);

    await vi.waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        section: 'private',
        text: '新的私密偏好\n',
        expectedRevision: 7
      });
    });
  });

  it('uses user-facing recovery copy when the account has no team context', () => {
    state.user.tenantId = undefined;
    const { container } = renderPage();

    expect(screen.getByText('当前账号未加入可用团队，记忆工作台暂不可用。')).toBeTruthy();
    expect(
      screen.getByText('请切换到已加入的团队后重试；如果仍无法使用，请退出后重新登录。')
    ).toBeTruthy();
    expect(container.textContent).not.toContain('/me.tenantId');
  });

  it('does not turn a failed sample save into stored memory', async () => {
    hooks.useImportMemories.mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn().mockRejectedValue(new Error('存储暂不可用'))
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    fireEvent.click(screen.getByRole('button', { name: '加载示例' }));
    await screen.findByText('存储暂不可用');
    expect(screen.getByLabelText('已保存条数').textContent).toBe('0');
    expect(screen.queryByText(/示例已加载/)).toBeNull();
  });

  it('renders only the saved response and clears local records on account change', async () => {
    const saved = {
      id: 'saved-1',
      title: '数据库确认的记忆',
      summary: '已保存',
      rawMarkdown: '核对后的内容',
      source: 'upload',
      kind: 'memory',
      links: [],
      pluginStatus: 'none',
      revision: 1
    };
    hooks.useImportMemories.mockReturnValue({
      isPending: false,
      mutateAsync: vi.fn().mockResolvedValue({ imported: 1, items: [saved] })
    });
    const page = renderPage();
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    fireEvent.click(screen.getByRole('button', { name: '加载示例' }));
    await screen.findByText('数据库确认的记忆');
    expect(screen.getByLabelText('已保存条数').textContent).toBe('1');
    state.user.id = 'different-user';
    page.rerender(
      <AntdApp>
        <MemoryRouter>
          <MemoryWorkbenchPage />
        </MemoryRouter>
      </AntdApp>
    );
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    expect(screen.getByLabelText('已保存条数').textContent).toBe('0');
    state.user.id = 'F7qkCdATouw2';
  });

  it('browses imported memories by source path', async () => {
    hooks.useMemoryItems.mockReturnValue({
      data: {
        items: [
          {
            id: 'nested-memory',
            occurredAt: null,
            title: 'USER',
            summary: '用户画像',
            source: 'openclaw',
            kind: 'persona',
            sourcePath: 'persona/USER.md',
            rawMarkdown: '# USER',
            links: [],
            pluginStatus: 'none'
          }
        ]
      },
      isLoading: false,
      isSuccess: true
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));

    fireEvent.click(screen.getByText('文件目录'));

    expect(await screen.findByLabelText('记忆文件目录')).toBeTruthy();
    expect(screen.getAllByText('persona')).toHaveLength(2);
    expect(screen.getByText('USER.md')).toBeTruthy();
  });

  it('edits Markdown in the import preview before submitting it', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ imported: 1, items: [] });
    hooks.useImportMemories.mockReturnValue({ mutateAsync, isPending: false });
    const { container } = renderPage();
    fireEvent.click(screen.getByRole('button', { name: '导入与浏览' }));
    const input = container.querySelector<HTMLInputElement>('input[accept]');
    const file = new File(['# 原始正文'], 'memory.md', { type: 'text/markdown' });
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve('# 原始正文')
    });

    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    const editor = await screen.findByRole('textbox', { name: '导入记忆正文' });
    fireEvent.click(editor);
    editor.innerHTML = '<h2>修改后的正文</h2><p>新的内容</p>';
    fireEvent.input(editor);
    fireEvent.blur(editor);
    await screen.findByText('预览已更新');
    fireEvent.click(screen.getByRole('button', { name: '写入工作台' }));

    await vi.waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [
            expect.objectContaining({
              rawMarkdown: '## 修改后的正文\n\n新的内容\n'
            })
          ]
        })
      );
    });
  });
});
