import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopHome from './DesktopHome';
import { desktopPreferencesKey } from '../../shared/systemAppearance/preferences';

const mocks = vi.hoisted(() => ({
  sessionPlugins: [] as unknown[],
  compose: vi.fn(),
  handoff: vi.fn(),
  recommendations: vi.fn(),
  auth: vi.fn(),
  files: vi.fn(),
  login: vi.fn(),
  tasks: vi.fn(),
  automations: vi.fn(),
  memoryScopes: vi.fn(),
  knowledge: vi.fn(),
  agents: vi.fn(),
  memory: vi.fn(),
  recent: vi.fn(),
  models: vi.fn(),
  runtimeModes: vi.fn(),
  readiness: vi.fn(),
  plugins: vi.fn(),
  workflows: vi.fn(),
  skills: vi.fn(),
  packageSkills: vi.fn()
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useQueries: () =>
    (mocks.recent().data?.sessions ?? []).map((session: Record<string, unknown>) => ({
      data: {
        session,
        kind: 'conversation',
        heading: '继续讨论',
        excerpt: '',
        pending: 0,
        results: []
      },
      isLoading: false
    })),
  useQuery: (options: { queryKey?: unknown[] }) => {
    if (options.queryKey?.[0] === 'session' && options.queryKey?.[1] === 'pluginCatalog')
      return { data: { items: mocks.sessionPlugins }, isLoading: false };
    if (options.queryKey?.[0] === 'system-readiness') return mocks.readiness(options);
    if (options.queryKey?.[0] === 'memory-scopes') return mocks.memoryScopes();
    if (options.queryKey?.[0] === 'memory-records') return mocks.memory(options.queryKey[1]);
    if (options.queryKey?.[0] === 'home-context') return query(undefined);
    if (
      ['sync-status-view', 'local-runtime-status', 'connections-view'].includes(
        String(options.queryKey?.[0])
      )
    )
      return query(undefined);
    if (options.queryKey?.[0] !== 'sessions')
      throw new Error('Unexpected query in desktop fixture');
    return mocks.recent(options);
  }
}));
vi.mock('../../shared/api/client', async (original) => ({
  ...(await original<object>()),
  apiCommand: mocks.compose
}));
vi.mock('../session/handoff', () => ({ submitSessionOneShot: mocks.handoff }));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: mocks.recommendations,
  apiQuery: mocks.files
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: mocks.auth,
  useAuthChallenge: () => ({ requestLogin: mocks.login })
}));
vi.mock('@keeco/shared/hooks', () => ({
  useMatters: mocks.tasks,
  useAutomationTasks: mocks.automations,
  useAutomationRuns: () => query([]),
  useKnowledgeBases: mocks.knowledge,
  useAgentCatalog: mocks.agents,
  useCollaborationRuns: mocks.recent,
  useSelfExecutionModels: mocks.models,
  useRuntimeModes: mocks.runtimeModes,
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
function setup(withDock = false, background = false, unified = false) {
  return render(
    <AntApp>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<DesktopHome background={background} unified={unified} />} />
          <Route path="/agent" element={<Destination />} />
          <Route path="*" element={<Destination />} />
        </Routes>
        {unified && (
          <Link to="/" state={{ newConversation: true }}>
            新会话
          </Link>
        )}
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
  mocks.sessionPlugins = [];
  mocks.compose.mockResolvedValue({ entries: [] });
  mocks.recommendations.mockResolvedValue({ recommendations: [] });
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
  mocks.memoryScopes.mockReturnValue(
    query(
      ['personal', 'global', 'team', 'agent'].map((kind) => ({
        kind,
        id: kind,
        label: kind,
        writable: true
      }))
    )
  );
  mocks.knowledge.mockReturnValue(query([]));
  mocks.agents.mockReturnValue(query([]));
  mocks.memory.mockReturnValue(query([]));
  mocks.recent.mockReturnValue(query({ sessions: [] }));
  mocks.models.mockReturnValue({
    ...query([]),
    providers: [],
    providersError: undefined,
    reloadProviders: vi.fn(),
    loadProviderModels: vi.fn()
  });
  mocks.runtimeModes.mockReturnValue(query([]));
  mocks.readiness.mockReturnValue({ data: { ready: true }, isPending: false, isError: false });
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

it.each([false, true])('opens the personal center from the account entry (dock=%s)', (withDock) => {
  setup(withDock);
  fireEvent.click(screen.getByRole('button', { name: '个人中心' }));
  expect(JSON.parse(screen.getByLabelText('会话交接').textContent ?? '{}').pathname).toBe(
    '/profile'
  );
});

describe('application desktop', () => {
  it('uses the existing composer below the unified home content without a desktop header', () => {
    const { container } = setup(false, false, true);
    expect(screen.getByRole('textbox', { name: '首页消息输入' })).toBeTruthy();
    expect(container.querySelector('.os-desktop-topbar')).toBeNull();
    expect(
      container
        .querySelector('.workspace-home-composer')
        ?.previousElementSibling?.classList.contains('workspace-home-scroll')
    ).toBe(true);
    expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '最近的成果' })).toBeNull();
    expect(screen.getByRole('button', { name: '打开扩展菜单' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '选择执行权限' })).toBeTruthy();
  });

  it('prepares an idea in the existing composer without submitting or overwriting a draft', () => {
    setup(false, false, true);
    const input = screen.getByRole('textbox', { name: '首页消息输入' }) as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: /理清一个想法/ }));
    expect(input.value).toBe('我有一个想法，想和你一起理一理：');
    expect(document.activeElement).toBe(input);
    expect(mocks.handoff).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '我写到一半的想法' } });
    fireEvent.click(screen.getByRole('button', { name: /理清一个想法/ }));
    expect(input.value).toBe('我写到一半的想法');
  });

  it('starts fresh in the home composer when new conversation is requested', () => {
    setup(false, false, true);
    const input = screen.getByRole('textbox', { name: '首页消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '上一份草稿' } });
    fireEvent.change(screen.getByLabelText('首页选择资料'), {
      target: { files: [new File(['test'], '旧附件.txt', { type: 'text/plain' })] }
    });
    fireEvent.click(screen.getByRole('link', { name: '新会话' }));
    expect(input.value).toBe('');
    expect(screen.queryByRole('button', { name: '移除附件 旧附件.txt' })).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  it('adds home file choices to the existing composer attachment flow without submitting', () => {
    setup(false, false, true);
    const input = screen.getByRole('textbox', { name: '首页消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '帮我看一下这份资料' } });
    const picker = screen.getByLabelText('首页选择资料');
    const click = vi.spyOn(picker as HTMLInputElement, 'click');
    fireEvent.click(screen.getByRole('button', { name: /读懂一份资料/ }));
    expect(click).toHaveBeenCalledOnce();
    fireEvent.change(picker, {
      target: { files: [new File(['test'], '我的资料.txt', { type: 'text/plain' })] }
    });
    expect(screen.getByRole('button', { name: '移除附件 我的资料.txt' })).toBeTruthy();
    expect(input.value).toBe('帮我看一下这份资料');
    expect(document.activeElement).toBe(input);
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  it('opens the existing session route from unified home activity', () => {
    mocks.recent.mockReturnValue(
      query({
        sessions: [
          { id: 'resume-session', title: '产品讨论', updatedAt: '2026-10-16T01:00:00.000Z' }
        ]
      })
    );
    setup(false, false, true);
    fireEvent.click(screen.getByRole('link', { name: /产品讨论/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/session/resume-session'
    });
  });

  it('lists the four recent sessions outside the bottom composer and resumes the selected session', () => {
    mocks.recent.mockReturnValue(
      query({
        sessions: [
          { id: 'companion', title: '交心', personalCompanion: true },
          ...Array.from({ length: 5 }, (_, index) => ({
            id: `session-${index}`,
            title: index === 1 ? '' : `最近工作 ${index}`,
            updatedAt: '2026-10-09T01:00:00.000Z'
          }))
        ]
      })
    );
    const { container } = setup();
    const recent = screen.getByRole('region', { name: '最近会话' });
    expect(container.querySelector('.os-desktop-compose-dock')?.previousElementSibling).toBe(
      recent
    );
    expect(within(recent).getAllByRole('link')).toHaveLength(4);
    expect(within(recent).queryByText('交心')).toBeNull();
    expect(within(recent).getByText('未命名会话')).toBeTruthy();
    expect(within(recent).queryByText('最近工作 4')).toBeNull();
    fireEvent.click(within(recent).getByRole('link', { name: /最近工作 0/ }));
    expect(JSON.parse(screen.getByLabelText('会话交接').textContent!)).toMatchObject({
      pathname: '/session/session-0'
    });
  });
  it('does not show a recent-session list when only the companion exists', () => {
    mocks.recent.mockReturnValue(
      query({ sessions: [{ id: 'companion', title: '交心', personalCompanion: true }] })
    );
    setup();
    expect(screen.queryByRole('region', { name: '最近会话' })).toBeNull();
  });
  it.each([true, false])(
    'hides cached recent sessions when signed out=%s or behind an application',
    (signedOut) => {
      if (signedOut) mocks.auth.mockReturnValue({ status: 'unauthenticated', user: null });
      mocks.recent.mockReturnValue(
        query({ sessions: [{ id: 'private-session', title: '私人会话' }] })
      );
      setup(false, !signedOut);
      expect(screen.queryByRole('region', { name: '最近会话' })).toBeNull();
      expect(mocks.recent).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    }
  );
  it('offers a retry when recent sessions fail to load', () => {
    const refetch = vi.fn();
    mocks.recent.mockReturnValue({ ...query(undefined), error: new Error('offline'), refetch });
    setup();
    fireEvent.click(
      within(screen.getByRole('region', { name: '最近会话' })).getByRole('button', { name: '重试' })
    );
    expect(refetch).toHaveBeenCalledOnce();
  });
  it('starts direct sessions with runtime capabilities despite obsolete saved plugin IDs', async () => {
    localStorage.setItem(
      'tlaic.app.collaboration-defaults',
      JSON.stringify({
        pluginIds: ['obsolete-plugin-catalog-id'],
        permission: 'always_ask'
      })
    );
    setup();
    fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
      target: { value: '帮我查找资料' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByLabelText('会话交接');
    expect(mocks.handoff).toHaveBeenCalledWith(
      '帮我查找资料',
      expect.objectContaining({
        plugins: [],
        executionOptions: expect.objectContaining({ approvalMode: 'always_ask' })
      })
    );
  });
  it.each([0, 1, 2])(
    'keeps personal model preferences out of a single agent binding (agents=%s)',
    async (count) => {
      localStorage.setItem(
        'tlaic.app.collaboration-defaults',
        JSON.stringify({ modelId: 'saved-model', permission: 'always_ask' })
      );
      mocks.agents.mockReturnValue(
        query([
          { id: 'agent-a', name: '报告助手' },
          { id: 'agent-b', name: '核验助手' }
        ])
      );
      setup();
      const input = screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement;
      for (const name of ['报告助手', '核验助手'].slice(0, count)) {
        fireEvent.change(input, { target: { value: input.value + '@' } });
        fireEvent.click(screen.getByRole('option', { name: new RegExp(name) }));
      }
      fireEvent.change(input, { target: { value: input.value + '查找报告' } });
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
      await screen.findByLabelText('会话交接');
      const options = mocks.handoff.mock.calls.at(-1)![1];
      if (count === 1) {
        expect(options.agentId).toBe('agent-a');
        expect(options).not.toHaveProperty('modelId');
        expect(options.executionOptions).toEqual({ approvalMode: 'always_ask' });
      } else {
        expect(options).not.toHaveProperty('modelId');
        expect(options).not.toHaveProperty('agentId');
        if (count === 2)
          expect(options.agents).toEqual([{ agentId: 'agent-a' }, { agentId: 'agent-b' }]);
      }
    }
  );
  it.each(['web', 'macos', 'windows'])(
    'keeps unopened applications off the signed-in %s desktop',
    (style) => {
      localStorage.setItem(desktopPreferencesKey, JSON.stringify({ desktop: style }));
      mocks.recent.mockReturnValue(query({ sessions: [{ id: 'work', title: '研究工作' }] }));
      const { container } = setup();
      for (const title of ['文件与资料', '自动化任务', '最近工作', '知识库', '应用商店', '记忆']) {
        expect(screen.queryByRole('region', { name: title })).toBeNull();
      }
      expect(container.querySelector('.os-desktop-centered')).toBeTruthy();
      expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
      expect(mocks.files).not.toHaveBeenCalled();
      expect(mocks.tasks).not.toHaveBeenCalled();
      expect(mocks.knowledge).not.toHaveBeenCalled();
      expect(mocks.automations).not.toHaveBeenCalled();
    }
  );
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
    expect(within(dock).getByRole('button', { name: '个人中心' })).toBeTruthy();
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
      expect(within(overview).getByRole('status', { name: '服务状态：服务可用' })).toBeTruthy();
      expect(within(overview).queryAllByRole('link')).toHaveLength(0);
      expect(within(overview).queryByText('知识库')).toBeNull();
      expect(within(overview).queryByText('智能体')).toBeNull();
      expect(mocks.readiness).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
      expect(screen.queryByRole('navigation', { name: '快捷开始' })).toBeNull();
    }
  );
  it.each([
    [{ isPending: true }, '检查中'],
    [{ data: { ready: false } }, '服务暂不可用'],
    [{ data: { ready: true }, isError: true }, '服务暂不可用']
  ])(
    'shows readiness failures even when an earlier successful result is cached',
    (state, label) => {
      mocks.readiness.mockReturnValue(state);
      setup();
      expect(screen.getByRole('status', { name: `服务状态：${label}` })).toBeTruthy();
      expect(screen.queryByRole('status', { name: '服务状态：服务可用' })).toBeNull();
    }
  );
  it('does not open a runtime connection or show connected status while signed out', () => {
    mocks.auth.mockReturnValue({ status: 'unauthenticated', user: null });
    setup();
    expect(mocks.readiness).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    expect(screen.getByRole('status', { name: '服务状态：未登录' })).toBeTruthy();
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
        fireEvent.click(screen.getByRole('button', { name: '输入选项' }));
        expect(screen.queryByRole('button', { name: /按需调用，当前/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
        const menu = screen.getByRole('menu', { name: '添加内容' });
        expect(screen.getByRole('button', { name: '插件，当前 0 项' })).toBeTruthy();
        expect(within(menu).getByRole('menuitem', { name: /知识库/ })).toBeTruthy();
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
  it('prepares a grounded recommendation without immediately starting work', async () => {
    mocks.recommendations.mockResolvedValue({
      recommendations: [
        { id: 'highlight', title: '发布验收', source: '重点', prompt: '一起核对发布验收的进展' }
      ]
    });
    setup();
    await waitFor(() => expect(mocks.recommendations).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /发布验收/ }));
    expect(
      (screen.getByRole('textbox', { name: '桌面消息输入' }) as HTMLTextAreaElement).value
    ).toBe('一起核对发布验收的进展');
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
    expect(mocks.tasks).not.toHaveBeenCalled();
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
  it('opens workspace search, filters application entries, and returns focus on Escape', async () => {
    mocks.auth.mockReturnValue({ status: 'anonymous', user: null });
    setup();
    const trigger = screen.getByRole('button', { name: '搜索工作空间' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: '搜索工作空间' });
    const input = within(dialog).getByRole('combobox', { name: '搜索工作空间内容' });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: '按计划执行任务并查看运行记录' } });
    const results = within(within(dialog).getByRole('listbox', { name: '搜索结果' }));
    expect(results.getByRole('option', { name: /任务/ })).toBeTruthy();
    expect(results.queryByRole('option', { name: /知识库/ })).toBeNull();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '搜索工作空间' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

it('preserves a Cordis plugin selection when starting a direct session', async () => {
  const selection = {
    cordis: { sourceNamespace: 'bundled', packageKey: 'office' },
    operations: ['session.office#create']
  };
  mocks.sessionPlugins = [
    { id: 'cordis:bundled:office', name: 'Office', selectable: true, selection, abilities: [] }
  ];
  setup();
  fireEvent.click(screen.getByRole('button', { name: '插件，当前 0 项' }));
  fireEvent.click(await screen.findByRole('button', { name: '加入组合 Office' }));
  fireEvent.click(screen.getByRole('button', { name: '保存组合' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '插件，当前 1 项' })).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: '桌面消息输入' }), {
    target: { value: '创建文档' }
  });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await screen.findByLabelText('会话交接');
  expect(mocks.handoff).toHaveBeenCalledWith(
    '创建文档',
    expect.objectContaining({ plugins: [selection] })
  );
});

vi.mock('../../shared/hooks/useUserDefaultModel', () => ({
  useUserDefaultModel: () => ({
    data: {
      defaultModelId: 'auto',
      effectiveModelId: 'default-model',
      displayName: 'Default',
      available: true
    },
    label: 'Default · 默认',
    save: { mutate: vi.fn() }
  })
}));
