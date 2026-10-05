import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopHome from './DesktopHome';
import { desktopPreferencesKey } from '../../shared/systemAppearance/preferences';

const mocks = vi.hoisted(() => ({
  handoff: vi.fn(),
  auth: vi.fn(),
  files: vi.fn(),
  login: vi.fn(),
  tasks: vi.fn(),
  automations: vi.fn(),
  coreMemory: vi.fn(),
  knowledge: vi.fn(),
  agents: vi.fn(),
  memory: vi.fn(),
  recent: vi.fn(),
  models: vi.fn(),
  runtimeModes: vi.fn(),
  runtimeStatus: vi.fn(),
  plugins: vi.fn(),
  workflows: vi.fn(),
  skills: vi.fn(),
  packageSkills: vi.fn()
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useQuery: (options: { queryKey?: unknown[] }) => {
    if (options.queryKey?.[0] !== 'sessions')
      throw new Error('Unexpected query in desktop fixture');
    return mocks.recent();
  }
}));
vi.mock('../session/handoff', () => ({ submitSessionOneShot: mocks.handoff }));
vi.mock('@tlaic/shared/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiQuery: mocks.files
}));
vi.mock('@tlaic/shared/auth', () => ({
  useAuth: mocks.auth,
  useAuthChallenge: () => ({ requestLogin: mocks.login })
}));
vi.mock('@tlaic/shared/hooks', () => ({
  useMatters: mocks.tasks,
  useAutomationTasks: mocks.automations,
  useAutomationRuns: () => query([]),
  useSelfCoreMemory: mocks.coreMemory,
  useKnowledgeBases: mocks.knowledge,
  useAaasAgents: mocks.agents,
  useMemoryItems: mocks.memory,
  useCollaborationRuns: mocks.recent,
  useSelfExecutionModels: mocks.models,
  useRuntimeModes: mocks.runtimeModes,
  useCollaborationRuntimeStatus: mocks.runtimeStatus,
  usePluginMarketOffers: mocks.plugins,
  usePluginCatalogPreview: mocks.plugins,
  useSelfWorkflows: mocks.workflows,
  useSelfSkills: mocks.skills,
  useStandardPackageSkills: mocks.packageSkills
}));
vi.mock('../../shared/api/asrStream', () => ({
  fetchAsrPreference: () => Promise.resolve({ mode: 'browser' })
}));
function Destination() {
  const location = useLocation();
  return (
    <output aria-label="会话交接">
      {JSON.stringify({
        pathname: location.pathname,
        search: location.search,
        state: location.state
      })}
    </output>
  );
}
function PersistentDesktop() {
  const location = useLocation();
  const collaborating = location.pathname.startsWith('/session');
  return (
    <>
      <DesktopHome background={collaborating} composerHidden={collaborating} />
      {collaborating && (
        <>
          <Destination />
          <Link to="/">返回桌面</Link>
        </>
      )}
    </>
  );
}
function setup(withDock = false, background = false) {
  return render(
    <AntApp>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<DesktopHome background={background} />} />
          <Route path="/agent" element={<Destination />} />
          <Route path="*" element={<Destination />} />
        </Routes>
        {withDock && (
          <nav aria-label="桌面应用栏">
            <div id="keeco-desktop-dock-actions" />
            <div id="keeco-desktop-dock-account" />
            <div id="keeco-desktop-dock-overlays" />
          </nav>
        )}
      </MemoryRouter>
    </AntApp>
  );
}
const query = (data: unknown) => ({
  data,
  isSuccess: true,
  isLoading: false,
  error: null,
  refetch: vi.fn()
});
beforeEach(() => {
  mocks.handoff.mockResolvedValue({ ok: true, sessionId: 'accepted-unified-session' });
  localStorage.clear();
  mocks.files.mockResolvedValue({
    data: [],
    ancestors: [],
    hasMore: false,
    directoriesReady: true
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  );
  mocks.auth.mockReturnValue({
    status: 'authenticated',
    user: { id: 'user-1', name: '测试用户', tenantId: 'tenant-1' }
  });
  mocks.tasks.mockReturnValue(query({ data: [] }));
  mocks.automations.mockReturnValue(query([]));
  mocks.coreMemory.mockReturnValue(
    query({ user: { text: '', private: '' }, teams: [], tenant: { text: '' } })
  );
  mocks.knowledge.mockReturnValue(query([]));
  mocks.agents.mockReturnValue(query([]));
  mocks.memory.mockReturnValue(query({ items: [] }));
  mocks.recent.mockReturnValue(query({ sessions: [] }));
  mocks.models.mockReturnValue({
    ...query([]),
    providers: [],
    providersError: undefined,
    reloadProviders: vi.fn(),
    loadProviderModels: vi.fn()
  });
  mocks.runtimeModes.mockReturnValue(query([]));
  mocks.runtimeStatus.mockReturnValue('connected');
  mocks.plugins.mockReturnValue(query({ items: [] }));
  mocks.workflows.mockReturnValue(query([]));
  mocks.skills.mockReturnValue(query([]));
  mocks.packageSkills.mockReturnValue(query([]));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('application desktop', () => {
  it('defaults to Web and opens every widget through a view-more link with window state', () => {
    mocks.recent.mockReturnValue(query({ sessions: [{ id: 'work', title: '研究工作' }] }));
    setup();
    expect(screen.getByRole('main', { name: 'web 桌面' })).toBeTruthy();
    for (const title of ['文件与资料', '自动化任务', '最近工作', '知识库', '应用商店', '记忆']) {
      const card = within(screen.getByRole('region', { name: title }));
      expect(card.getByRole('link', { name: `查看更多${title}` }).textContent).toContain(
        '查看更多'
      );
      expect(card.getByRole('group', { name: '窗口操作' })).toBeTruthy();
    }
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '保留 Web 草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '浏览技能' }));
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('保留 Web 草稿');
    fireEvent.click(screen.getByRole('link', { name: '查看更多应用商店' }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/market/skills',
      state: { desktopWindowMaximized: true }
    });
  });
  it('browses agents inside the market card and starts a collaboration with the selected agent', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    mocks.agents.mockReturnValue(
      query([{ id: 'research-agent', name: '研究助手', description: '整理资料与证据' }])
    );
    setup();
    const card = within(screen.getByRole('region', { name: '应用商店' }));
    expect(card.queryByText('为工作，添一种能力')).toBeNull();
    expect(card.queryByText('找到合适的伙伴、工具与经验。')).toBeNull();
    expect(card.queryByRole('navigation', { name: '应用商店分类' })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: '浏览智能体' }));
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    expect(card.getByRole('region', { name: '智能体列表' })).toBeTruthy();
    expect(card.getByRole('link', { name: '查看全部智能体' }).getAttribute('href')).toBe(
      '/market/agents'
    );
    fireEvent.click(card.getByRole('link', { name: /研究助手/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/agent',
      state: { mentionAgent: { id: 'research-agent', name: '研究助手' } }
    });
  });
  it('browses and filters workflows locally, then opens the selected workflow', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    mocks.workflows.mockReturnValue(
      query([{ id: 'flow-1', name: '研究报告', description: '整理文献' }])
    );
    setup();
    const card = within(screen.getByRole('region', { name: '应用商店' }));
    fireEvent.click(card.getByRole('button', { name: '浏览工作流' }));
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    fireEvent.change(card.getByRole('searchbox', { name: '筛选工作流列表' }), {
      target: { value: '不存在' }
    });
    expect(card.getByText('没有匹配的结果')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: '清除筛选' }));
    expect(card.getByRole('link', { name: '查看全部工作流' }).getAttribute('href')).toBe(
      '/market/workflows'
    );
    fireEvent.click(card.getByRole('link', { name: /研究报告/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/market/workflow',
      search: '?id=flow-1'
    });
  });
  it('opens plugin products using the catalog package key and source namespace', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    mocks.plugins.mockReturnValue(
      query({
        items: [
          {
            product: {
              packageKey: 'acme.search',
              sourceNamespace: 'partner',
              name: '检索工具',
              summary: '查找资料'
            }
          }
        ]
      })
    );
    setup();
    const card = within(screen.getByRole('region', { name: '应用商店' }));
    fireEvent.click(card.getByRole('button', { name: '浏览插件' }));
    expect(mocks.plugins).toHaveBeenCalledWith('tenant-1', true);
    fireEvent.click(card.getByRole('link', { name: /检索工具/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/market/plugin',
      search: '?id=acme.search&sourceId=partner'
    });
  });
  it('retries failed workflow loads and returns to the market overview', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    const refetch = vi.fn();
    mocks.workflows.mockReturnValue({ ...query([]), error: new Error('offline'), refetch });
    setup();
    const card = within(screen.getByRole('region', { name: '应用商店' }));
    fireEvent.click(card.getByRole('button', { name: '浏览工作流' }));
    fireEvent.click(card.getByRole('button', { name: '重新加载' }));
    expect(refetch).toHaveBeenCalledOnce();
    fireEvent.click(card.getByRole('button', { name: '返回能力入口' }));
    for (const name of ['浏览智能体', '浏览插件', '浏览技能', '浏览工作流']) {
      expect(card.getByRole('button', { name })).toBeTruthy();
    }
  });
  it('browses real files locally and expands the selected file at the same path', async () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    const entry = {
      id: 'doc',
      name: '实际报告.docx',
      kind: 'document',
      mediaType: 'text/plain',
      sizeBytes: 10,
      updatedAt: '2026-09-27'
    };
    mocks.files.mockImplementation(async (_path, options) => ({
      data: options.query.parentId
        ? [entry]
        : [{ ...entry, id: 'folder', name: '实际文件夹', kind: 'folder' }],
      ancestors: options.query.parentId ? [{ id: 'folder', name: '实际文件夹' }] : [],
      hasMore: false,
      directoriesReady: true
    }));
    setup();
    const card = within(screen.getByRole('region', { name: '文件与资料' }));
    expect(card.queryByText('个人知识文档')).toBeNull();
    fireEvent.click(await card.findByRole('button', { name: '实际文件夹' }));
    fireEvent.click(await card.findByRole('button', { name: '实际报告.docx' }));
    fireEvent.click(card.getByRole('button', { name: '列表视图' }));
    const sidebar = card.getByRole('navigation', { name: '资料范围' });
    const requestsBeforeSwitch = mocks.files.mock.calls.length;
    for (const name of ['团队空间', '工作成果', '个人空间']) {
      fireEvent.click(within(sidebar).getByRole('button', { name }));
      expect(card.getByRole('navigation', { name: '资料范围' })).toBe(sidebar);
    }
    expect(mocks.files.mock.calls.length).toBe(requestsBeforeSwitch);
    expect(card.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    expect(card.getByRole('button', { name: '实际报告.docx' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    fireEvent.click(card.getByRole('button', { name: '打开文件与资料窗口' }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/files',
      search: '?section=self&folderId=folder&fileKind=document&fileId=doc&layout=list'
    });
  });
  it('returns to the actual root directory from the compact breadcrumb', async () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    mocks.files.mockImplementation(async (_path, options) => ({
      data: options.query.parentId
        ? []
        : [{ id: 'folder', name: '项目文件', kind: 'folder', mediaType: '' }],
      ancestors: options.query.parentId ? [{ id: 'folder', name: '项目文件' }] : [],
      hasMore: false,
      directoriesReady: true
    }));
    setup();
    const card = within(screen.getByRole('region', { name: '文件与资料' }));
    fireEvent.click(await card.findByRole('button', { name: '项目文件' }));
    await card.findByText('这里还没有文件');
    fireEvent.click(card.getByRole('button', { name: '我的文件' }));
    await card.findByRole('button', { name: '项目文件' });
    expect(screen.queryByLabelText('会话交接')).toBeNull();
  });
  it.each(['files', 'market'])(
    'expands the shared %s app at its current location and preserves the desktop draft',
    (app) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
      setup();
      fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
        target: { value: '保留草稿' }
      });
      fireEvent.click(
        screen.getByRole('button', { name: app === 'files' ? '团队空间' : '浏览技能' })
      );
      expect(screen.queryByLabelText('会话交接')).toBeNull();
      expect(
        (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
      ).toBe('保留草稿');
      fireEvent.click(
        screen.getByRole('button', {
          name: app === 'files' ? '打开文件与资料窗口' : '打开应用商店窗口'
        })
      );
      expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject(
        app === 'files'
          ? { pathname: '/files', search: '?section=tenant' }
          : { pathname: '/market/skills', search: '' }
      );
    }
  );
  it('lists authoritative Sessions and opens a new Session draft', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    mocks.recent.mockReturnValue(query({ sessions: [{ id: 'work', title: '研究工作' }] }));
    mocks.tasks.mockReturnValue(query({ data: [{ matterId: 'task', title: '推进研究任务' }] }));
    setup();
    const card = screen.getByRole('region', { name: '最近工作' });
    expect(within(card).queryByText('继续上次的工作')).toBeNull();
    expect(within(card).queryByText('把资料、知识与智能体连接起来，让工作持续向前。')).toBeNull();
    expect(within(card).queryByRole('img', { name: '雪山与湖泊' })).toBeNull();
    expect(within(card).queryByRole('navigation', { name: '工作空间工具' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'AI 协作' })).toBeNull();
    expect(within(card).queryByRole('button', { name: '知识' })).toBeNull();
    expect(within(card).queryByRole('button', { name: '任务' })).toBeNull();
    expect(within(card).queryByText('推进研究任务')).toBeNull();
    expect(within(card).getByRole('region', { name: '最近会话' })).toBeTruthy();
    expect(
      within(card)
        .getByRole('link', { name: /新建会话/ })
        .getAttribute('href')
    ).toBe('/session');
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    expect(within(card).getByRole('link', { name: '研究工作' }).getAttribute('href')).toBe(
      '/session/work'
    );
    fireEvent.click(within(card).getByRole('link', { name: /新建会话/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/session'
    });
  });
  it('keeps the shared composer outside the widget grid while app windows are open', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    const { container } = setup(true, true);
    const grid = container.querySelector('.os-desktop-grid');
    expect(grid?.getAttribute('aria-hidden')).toBe('true');
    expect(grid?.querySelector('.os-session-compose')).toBeNull();
    expect(container.querySelector('.os-desktop-compose-dock .os-session-compose')).toBeTruthy();
    expect(container.querySelector('.os-desktop-compose-dock')?.hasAttribute('inert')).toBe(false);
  });
  it('hands off text and files once and restores an empty desktop composer on return', async () => {
    const { container } = render(
      <AntApp>
        <MemoryRouter>
          <PersistentDesktop />
        </MemoryRouter>
      </AntApp>
    );
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '分析这份资料' }
    });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    const handoff = JSON.parse((await screen.findByLabelText('会话交接')).textContent!);
    expect(handoff.pathname).toBe('/session/accepted-unified-session');
    expect(handoff.search).toBe('');
    expect(handoff.state).toBeNull();
    expect(mocks.handoff).toHaveBeenCalledOnce();
    expect(mocks.handoff).toHaveBeenCalledWith(
      '分析这份资料',
      expect.objectContaining({ files: [expect.any(File)] })
    );
    expect(screen.queryByRole('textbox', { name: '桌面消息输入' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '返回桌面' }));
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('');
    expect(screen.queryByLabelText('notes.txt', { exact: true })).toBeNull();
  });
  it('keeps desktop controls in the Dock and fills the header with shortcuts and the clock', async () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    const { container } = setup(true);
    const dock = screen.getByRole('navigation', { name: '桌面应用栏' });
    await waitFor(() =>
      expect(within(dock).getByRole('button', { name: '搜索工作空间' })).toBeTruthy()
    );
    expect(within(dock).getByRole('link', { name: '通知中心' })).toBeTruthy();
    expect(within(dock).getByRole('button', { name: '我的账户' })).toBeTruthy();
    // “更多”不再占用 dock 动作列：它作为普通应用排在“系统设置”之后
    // （由 DesktopWorkspace 渲染，不在本 harness 中）。
    expect(within(dock).queryByRole('button', { name: '全部应用' })).toBeNull();
    expect(within(dock).queryByRole('link', { name: '系统设置' })).toBeNull();
    expect(container.querySelector('.os-topbar .os-topbar-actions')).toBeNull();
    expect(container.querySelector('.os-topbar .os-brand img')).toBeTruthy();
    expect(container.querySelector('.os-topbar .os-header-capabilities')).toBeNull();
    expect(container.querySelector('.os-topbar .os-clock')).toBeTruthy();
  });
  it.each(['web', 'macos', 'windows'])(
    'places runtime status immediately before the clock in the %s header',
    (style) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
      const { container } = setup();
      const overview = screen.getByRole('region', { name: '系统概览' });
      expect(container.querySelector('.os-header-runtime')?.firstElementChild).toBe(overview);
      expect(overview.nextElementSibling?.getAttribute('aria-label')).toBe('日期与时间');
      expect(within(overview).getByRole('status', { name: '运行时连接：已连接' })).toBeTruthy();
      expect(within(overview).queryAllByRole('link')).toHaveLength(0);
      expect(within(overview).queryByText('知识库')).toBeNull();
      expect(within(overview).queryByText('智能体')).toBeNull();
      expect(mocks.runtimeStatus).toHaveBeenCalledWith(true);
      expect(screen.queryByRole('navigation', { name: '快捷开始' })).toBeNull();
    }
  );
  it.each([
    ['connecting', '连接中'],
    ['reconnecting', '重连中'],
    ['degraded', '连接不稳定'],
    ['disconnected', '未连接']
  ])('shows the actual runtime state %s without reporting a healthy connection', (state, label) => {
    mocks.runtimeStatus.mockReturnValue(state);
    setup();
    expect(screen.getByRole('status', { name: `运行时连接：${label}` })).toBeTruthy();
    expect(screen.queryByRole('status', { name: '运行时连接：已连接' })).toBeNull();
  });
  it('does not open a runtime connection or show connected status while signed out', () => {
    mocks.auth.mockReturnValue({ status: 'unauthenticated', user: null });
    setup();
    expect(mocks.runtimeStatus).toHaveBeenCalledWith(false);
    expect(screen.getByRole('status', { name: '运行时连接：未登录' })).toBeTruthy();
  });
  it.each(['macos', 'windows'])(
    'keeps task and memory widgets available on an empty %s desktop',
    (style) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
      setup();
      expect(screen.queryByRole('region', { name: '最近工作' })).toBeNull();
      expect(screen.getByRole('region', { name: '系统概览' })).toBeTruthy();
      expect(
        within(screen.getByRole('region', { name: '记忆' })).getByText('值得记住的事，留在这里')
      ).toBeTruthy();
      expect(
        within(screen.getByRole('region', { name: '自动化任务' })).getByText('还没有已安排的任务')
      ).toBeTruthy();
      expect(screen.queryByText('AI Workspace')).toBeNull();
      expect(screen.queryByRole('navigation', { name: '应用导航' })).toBeNull();
      expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
      if (style === 'ios' || style === 'android') {
        expect(screen.queryByRole('button', { name: /按需调用，当前/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
        const menu = screen.getByRole('menu', { name: '添加内容' });
        expect(within(menu).getByRole('menuitem', { name: /工具/ })).toBeTruthy();
      }
    }
  );
  it.each(['web', 'macos', 'windows'])(
    'folds, dismisses and restores %s desktop cards through their window controls',
    (style) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
      setup();
      const card = screen.getByRole('region', { name: '文件与资料' });
      fireEvent.click(within(card).getByRole('button', { name: '收起文件与资料卡片' }));
      expect(card.className).toContain('is-collapsed');
      fireEvent.click(within(card).getByRole('button', { name: '展开文件与资料卡片' }));
      expect(card.className).not.toContain('is-collapsed');
      fireEvent.click(within(card).getByRole('button', { name: '关闭文件与资料卡片' }));
      expect(screen.queryByRole('region', { name: '文件与资料' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '恢复桌面卡片' }));
      expect(screen.getByRole('region', { name: '文件与资料' })).toBeTruthy();
    }
  );
  it('renders the Windows desktop with the shared pane set instead of platform-specific panes', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'windows' }));
    mocks.recent.mockReturnValue(query({ sessions: [{ id: 'work', title: '研究工作' }] }));
    mocks.agents.mockReturnValue(
      query([{ id: 'research-agent', name: '研究助手', description: '整理资料与证据' }])
    );
    setup();
    for (const title of ['文件与资料', '自动化任务', '最近工作', '知识库', '应用商店', '记忆']) {
      expect(screen.getByRole('region', { name: title })).toBeTruthy();
    }
    expect(screen.queryByText('已固定')).toBeNull();
    expect(screen.queryByRole('region', { name: '智能体中心' })).toBeNull();
    expect(
      within(screen.getByRole('region', { name: '最近工作' })).getByRole('link', {
        name: '研究工作'
      })
    ).toBeTruthy();
  });
  it('raises overlapping panes through pointer and keyboard interaction', () => {
    localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: 'macos' }));
    setup();
    const files = screen.getByRole('region', { name: '文件与资料' });
    const memory = screen.getByRole('region', { name: '记忆' });
    fireEvent.pointerDown(files);
    expect(files.getAttribute('data-foreground')).toBe('true');
    expect(memory.hasAttribute('data-foreground')).toBe(false);
    fireEvent.focus(within(memory).getByRole('button', { name: '隐私记忆' }));
    expect(memory.getAttribute('data-foreground')).toBe('true');
    expect(files.hasAttribute('data-foreground')).toBe(false);
  });
  it.each(['web', 'windows', 'macos', 'android', 'ios'])(
    'renders %s without host OS chrome',
    (style) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
      if (style === 'android' || style === 'ios') {
        localStorage.setItem(desktopPreferencesKey, JSON.stringify({ mobile: style }));
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
          style === 'ios'
            ? 'Mozilla/5.0 (iPhone; CPU iPhone OS)'
            : 'Mozilla/5.0 (Linux; Android 15)'
        );
        vi.stubGlobal(
          'matchMedia',
          vi.fn(() => ({
            matches: true,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn()
          }))
        );
      }
      const { container } = setup();
      expect(screen.getByRole('main', { name: `${style} 桌面` })).toBeTruthy();
      expect(container.querySelector('[data-os-style]')?.getAttribute('data-os-style')).toBe(style);
      expect(screen.queryByRole('navigation', { name: /任务栏|Dock|系统菜单/ })).toBeNull();
      expect(screen.queryByLabelText('开始菜单')).toBeNull();
      expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
      if (style === 'ios' || style === 'android') {
        expect(screen.queryByRole('button', { name: /按需调用，当前/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
        const menu = screen.getByRole('menu', { name: '添加内容' });
        expect(within(menu).getByRole('menuitem', { name: /工具/ })).toBeTruthy();
      }
    }
  );
  it('submits the composer text, files and execution choices through Session admission', async () => {
    const { container } = setup();
    const input = screen.getByRole('textbox', { name: '桌面消息输入' });
    fireEvent.change(input, { target: { value: '分析这份资料 & 给出建议' } });
    const file = new File(['test'], 'research.txt', { type: 'text/plain' });
    const picker = container.querySelector('input[type="file"]');
    expect(picker).toBeTruthy();
    fireEvent.change(picker!, { target: { files: [file] } });
    expect(screen.getByLabelText('research.txt', { exact: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    const handoff = JSON.parse((await screen.findByLabelText('会话交接')).textContent!);
    expect(handoff.pathname).toBe('/session/accepted-unified-session');
    expect(mocks.handoff).toHaveBeenCalledWith(
      '分析这份资料 & 给出建议',
      expect.objectContaining({
        files: [file],
        executionOptions: {
          approvalMode: 'on_demand',
          modelParameters: {}
        }
      })
    );
  });
  it.each([
    ['click', false],
    ['enter', false],
    ['click', true],
    ['enter', true]
  ])(
    'sends through %s with attachments=%s when crypto.randomUUID is unavailable',
    async (action, withAttachments) => {
      vi.stubGlobal('crypto', {
        getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto)
      });
      const { container } = setup();
      const input = screen.getByRole('textbox', { name: '桌面消息输入' });
      fireEvent.change(input, { target: { value: '整理这份资料' } });
      if (withAttachments) {
        fireEvent.change(container.querySelector('input[type="file"]')!, {
          target: { files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })] }
        });
        expect(screen.getByLabelText('notes.txt', { exact: true })).toBeTruthy();
      }
      if (action === 'click') fireEvent.click(screen.getByRole('button', { name: '发送' }));
      else fireEvent.keyDown(input, { key: 'Enter' });
      const handoff = JSON.parse((await screen.findByLabelText('会话交接')).textContent!);
      expect(mocks.handoff).toHaveBeenCalledOnce();
      expect(mocks.handoff).toHaveBeenCalledWith(
        '整理这份资料',
        expect.objectContaining({
          files: withAttachments ? [expect.any(File)] : []
        })
      );
      expect(handoff.pathname).toBe('/session/accepted-unified-session');
      expect(handoff.search).toBe('');
      expect(handoff.state).toBeNull();
    }
  );
  it('passes the selected execution permission from the shared composer', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '选择执行权限' }));
    fireEvent.click(screen.getByText('请求批准'));
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '整理项目资料' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByLabelText('会话交接');
    expect(mocks.handoff).toHaveBeenCalledWith(
      '整理项目资料',
      expect.objectContaining({
        executionOptions: expect.objectContaining({ approvalMode: 'always_ask' })
      })
    );
  });
  it('prepares suggestion text without immediately starting work', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '生成一份研究报告' }));
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('生成一份研究报告');
    expect(screen.queryByLabelText('会话交接')).toBeNull();
  });
  it('requires login before submitting and keeps the typed draft', () => {
    mocks.auth.mockReturnValue({ status: 'anonymous', user: null });
    setup();
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '保留这个草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(mocks.login).toHaveBeenCalledWith('manual');
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('保留这个草稿');
    expect(mocks.tasks.mock.calls[0]?.[1]).toMatchObject({ enabled: false });
  });
  it('browses knowledge locally and expands its selected scope, base and layout', () => {
    mocks.knowledge.mockImplementation((scope) =>
      query([
        {
          id: scope + '-base',
          name: scope === 'self' ? '我的研究' : '团队手册',
          itemCount: 2,
          enabled: true,
          description: '检索与引用的依据'
        }
      ])
    );
    setup();
    const card = within(screen.getByRole('region', { name: '知识库' }));
    const sidebar = card.getByRole('navigation', { name: '知识库分类' });
    fireEvent.click(within(sidebar).getByRole('button', { name: '团队知识库' }));
    fireEvent.click(card.getByRole('button', { name: '列表视图' }));
    fireEvent.click(card.getByRole('button', { name: /团队手册/ }));
    expect(card.getByText('检索与引用的依据')).toBeTruthy();
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    expect(card.getByRole('navigation', { name: '知识库分类' })).toBe(sidebar);
    fireEvent.click(card.getByRole('link', { name: '查看更多知识库' }));
    const destination = JSON.parse(screen.getByLabelText('会话交接').textContent!);
    expect(destination.pathname).toBe('/knowledge');
    expect(destination.search).toContain('scope=tenant');
    expect(destination.search).toContain('layout=list');
    expect(destination.search).toContain('id=tenant-base');
    expect(destination.state.desktopWindowMaximized).toBe(true);
  });
  it('switches memory in place and expands the current private section', () => {
    mocks.coreMemory.mockReturnValue(
      query({ user: { text: '公开偏好', private: '隐私偏好' }, teams: [], tenant: { text: '' } })
    );
    setup();
    const card = within(screen.getByRole('region', { name: '记忆' }));
    const sidebar = card.getByRole('navigation', { name: '记忆分类' });
    fireEvent.click(within(sidebar).getByRole('button', { name: '隐私记忆' }));
    expect(card.getByText('隐私偏好')).toBeTruthy();
    expect(card.queryByText('公开偏好')).toBeNull();
    expect(card.getByRole('navigation', { name: '记忆分类' })).toBe(sidebar);
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    fireEvent.click(card.getByRole('link', { name: '查看更多记忆' }));
    expect(screen.getByLabelText('会话交接').textContent).toContain('section=private');
  });
  it('filters scheduled automations locally and opens the selected automation', () => {
    const task = {
      id: 'daily',
      name: '每日简报',
      prompt: '汇总今天的重点',
      enabled: true,
      schedule: { kind: 'daily', time: '09:00' },
      permission: 'auto_approve',
      source: 'manual'
    };
    mocks.automations.mockReturnValue(
      query([task, { ...task, id: 'paused', name: '每周回顾', enabled: false }])
    );
    setup();
    const card = within(screen.getByRole('region', { name: '自动化任务' }));
    const sidebar = card.getByRole('navigation', { name: '自动化任务分类' });
    fireEvent.click(within(sidebar).getByRole('button', { name: '已暂停' }));
    expect(card.queryByText('每日简报')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: /每周回顾/ }));
    expect(card.getByText('汇总今天的重点')).toBeTruthy();
    expect(card.getByRole('navigation', { name: '自动化任务分类' })).toBe(sidebar);
    expect(screen.queryByLabelText('会话交接')).toBeNull();
    fireEvent.click(card.getByRole('link', { name: '查看更多自动化任务' }));
    const destination = JSON.parse(screen.getByLabelText('会话交接').textContent!);
    expect(destination.pathname).toBe('/automations/edit');
    expect(destination.search).toBe('?id=paused');
  });
  it('shows server errors and retries without fabricating tasks', () => {
    const retry = vi.fn();
    mocks.automations.mockReturnValue({
      ...query(undefined),
      isSuccess: false,
      error: new Error('offline'),
      refetch: retry
    });
    setup();
    const tasks = screen.getByRole('region', { name: '自动化任务' });
    expect(within(tasks).getByText('暂时无法加载')).toBeTruthy();
    fireEvent.click(within(tasks).getByRole('button', { name: '重新加载' }));
    expect(retry).toHaveBeenCalled();
  });
  it('opens the 更多 window from the topbar entry placed after 系统设置', () => {
    const { container } = setup();
    const actions = container.querySelector('.os-topbar .os-topbar-actions') as HTMLElement;
    const settings = actions.querySelector('a[aria-label="系统设置"]')!;
    const more = within(actions).getByRole('button', { name: '全部应用' });
    // “更多”紧跟“系统设置”之后（图标入口，省略号符号）。
    expect(settings.nextElementSibling).toBe(more);
    fireEvent.click(more);
    expect(
      JSON.parse(screen.getByRole('status', { name: '会话交接' }).textContent ?? '{}')
    ).toMatchObject({
      pathname: '/applications'
    });
  });
  it('opens workspace search, filters application entries, and returns focus on Escape', () => {
    mocks.auth.mockReturnValue({ status: 'anonymous', user: null });
    setup();
    const trigger = screen.getByRole('button', { name: '搜索工作空间' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '搜索工作空间' });
    const input = within(dialog).getByRole('searchbox', { name: '搜索工作空间内容' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: '按计划执行任务并查看运行记录' } });
    expect(within(dialog).getByRole('option', { name: /任务/ })).toBeTruthy();
    expect(within(dialog).queryByRole('option', { name: /知识库/ })).toBeNull();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '搜索工作空间' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
