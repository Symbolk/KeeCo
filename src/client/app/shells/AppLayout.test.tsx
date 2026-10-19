import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import SettingsPage from '../pages/SettingsPage';
import { userTaskDefaultsStorageKey } from '../pages/userTaskDefaults';
import AppLayout, { sandboxMenuVerticalPositionStorageKey } from './AppLayout';
import { useAppFrame } from './AppFrame';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';

const sharedMock = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useAccountQuotas: vi.fn(),
  useSubmitFeedback: vi.fn(),
  useCollaborationRuns: vi.fn(),
  useAgentCatalog: vi.fn(),
  useSelfSkills: vi.fn(),
  useSelfPluginCatalog: vi.fn(),
  usePluginMarketOffers: vi.fn(),
  useSelfExecutionModels: vi.fn(),
  useUserTaskDefaultsQuery: vi.fn(),
  useUpdateUserTaskDefaults: vi.fn(),
  useCollaborationPluginCatalog: vi.fn()
}));

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useAccountQuotas: sharedMock.useAccountQuotas,
    useSubmitFeedback: sharedMock.useSubmitFeedback,
    useCollaborationRuns: sharedMock.useCollaborationRuns,
    useAgentCatalog: sharedMock.useAgentCatalog,
    useSelfSkills: sharedMock.useSelfSkills,
    useSelfPluginCatalog: sharedMock.useSelfPluginCatalog,
    usePluginMarketOffers: sharedMock.usePluginMarketOffers,
    useSelfExecutionModels: sharedMock.useSelfExecutionModels,
    useUserTaskDefaultsQuery: sharedMock.useUserTaskDefaultsQuery,
    useUpdateUserTaskDefaults: sharedMock.useUpdateUserTaskDefaults,
    useCollaborationPluginCatalog: sharedMock.useCollaborationPluginCatalog
  };
});

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: sharedMock.useAuth,
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

vi.mock('../../shared/auth/AccountLoginMethods', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/auth/AccountLoginMethods')>()),
  useAccountLoginMethods: () => ({
    data: { passwordEnabled: true, localDefault: false, external: [] },
    isLoading: false
  })
}));

// AccountWorkContexts reads the AuthContext directly (not the shared barrel);
// mirror the signed-in fixture so the account section renders in jsdom.
vi.mock('../../shared/auth/useCurrentUser', () => {
  const fixtureUser = {
    id: 'u1',
    name: '张小明',
    email: 'zhangxiaoming@example.test',
    roles: ['member'],
    tenantId: 'tenant-a'
  };
  return {
    useCurrentUser: () => fixtureUser,
    useAuth: () => ({ user: fixtureUser })
  };
});

function renderWithQueries(ui: ReactNode) {
  // Search and account contexts share the same provider as the real app shell.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('AppLayout', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800
    });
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

    sharedMock.useAuth.mockReturnValue({
      user: {
        id: 'u1',
        name: '张小明',
        email: 'zhangxiaoming@example.test',
        roles: ['member'],
        tenantId: 'tenant-a'
      },
      status: 'authenticated',
      activateLogin: vi.fn(),
      logout: vi.fn(),
      login: vi.fn(),
      completeExternalLogin: vi.fn(),
      refreshUser: vi.fn()
    });
    sharedMock.useAccountQuotas.mockReturnValue({
      data: [
        {
          tenantId: 'tenant-a',
          tenantName: '测试企业',
          kind: 'organization',
          status: 'available',
          quota: {
            tenantId: 'tenant-a',
            subjectType: 'user',
            subjectId: 'u1',
            month: '2026-07',
            tokenLimit: 1_000_000,
            costLimitCents: 10_000,
            usedTokens: 120_000,
            usedCostCents: 1250
          }
        }
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn()
    });
    sharedMock.useSubmitFeedback.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false
    });
    sharedMock.useCollaborationRuns.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      isError: false
    });
    sharedMock.useAgentCatalog.mockReturnValue({ data: [], isLoading: false });
    sharedMock.useSelfSkills.mockReturnValue({ data: [], isLoading: false });
    sharedMock.useSelfPluginCatalog.mockReturnValue({ data: [], isLoading: false });
    sharedMock.usePluginMarketOffers.mockReturnValue({ data: { items: [] }, isLoading: false });
    sharedMock.useSelfExecutionModels.mockReturnValue({ data: [], isLoading: false });
    sharedMock.useUserTaskDefaultsQuery.mockReturnValue({ data: undefined, isLoading: false });
    sharedMock.useCollaborationPluginCatalog.mockReturnValue({
      data: { items: [] },
      isLoading: false,
      error: null
    });
    sharedMock.useUpdateUserTaskDefaults.mockReturnValue({
      mutate: vi.fn(),
      isPending: false
    });
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem('tlaic.app.collaboration-defaults');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderAt(path: string) {
    return renderWithQueries(
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<div>Deck child</div>} />
              <Route path="/session" element={<div>Session child</div>} />
              <Route path="/session/:id" element={<div>Session child</div>} />
              <Route path="/market" element={<div>智能体 child</div>} />
              <Route path="/market/agents" element={<div>智能体 child</div>} />
              <Route path="/market/skills" element={<div>智能体 child</div>} />
              <Route path="/market/plugins" element={<div>智能体 child</div>} />
              <Route path="/market/agent" element={<div>智能体编辑器</div>} />
              <Route path="/market/workflow" element={<div>工作流编辑器</div>} />
              <Route path="/market/skill" element={<div>技能详情</div>} />
              <Route path="/market/plugin" element={<div>插件详情</div>} />
              <Route path="/profile" element={<div>Profile child</div>} />
              <Route path="/profile/token" element={<div>Profile token child</div>} />
              <Route path="/notifications" element={<div>Notifications child</div>} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/workspace/*" element={<div>Workspace child</div>} />
              <Route
                path="/workspace/:installationId/*"
                element={<div>Workspace surface child</div>}
              />
              <Route path="/agent" element={<div>Agent child</div>} />
            </Route>
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AntdApp>
    );
  }

  it.each(['/session', '/session/session-one'])(
    'uses a bounded workspace for %s so the composer stays inside the window',
    (path) => {
      const { container } = renderAt(path);
      expect(screen.getByText('Session child').closest('.app-site-content-workspace')).toBeTruthy();
      expect(container.querySelector('.app-site-content.w-full')).toBeNull();
    }
  );

  it('gives the desktop its own application navigation without a second shell', () => {
    const { container } = renderAt('/');
    expect(screen.getByText('Deck child')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-os-desktop')).toBeTruthy();
    expect(container.querySelector('.app-site-header')).toBeNull();
    expect(screen.queryByRole('complementary', { name: '业务导航' })).toBeNull();
  });

  it('renders an app page without a global create-agent action in the header', () => {
    renderAt('/market');

    expect(screen.getByRole('button', { name: '打开导航菜单' })).toBeTruthy();
    expect(document.querySelector('.app-brand-logo')).toBeNull();
    expect(screen.getByText('智能体 child')).toBeTruthy();
    expect(screen.queryByText('新建智能体')).toBeNull();
    expect(screen.queryByRole('button', { name: '平台功能反馈' })).toBeNull();
    expect(screen.queryByText('运行正常')).toBeNull();
  });

  it('keeps the Deck account row without rendering the independent-site navigation', async () => {
    const { container } = renderAt('/?prompt=');

    expect(screen.getByText('Deck child')).toBeTruthy();
    const header = container.querySelector('.app-site-header');
    expect(header).toBeTruthy();
    expect(
      within(header as HTMLElement).getByRole('button', { name: '打开导航菜单' })
    ).toBeTruthy();
    expect((header as HTMLElement).querySelectorAll('.app-brand-logo')).toHaveLength(0);
    expect(
      within(header as HTMLElement).queryByRole('navigation', { name: '主要功能入口' })
    ).toBeNull();
    expect(
      within(header as HTMLElement).queryByRole('navigation', { name: '辅助入口' })
    ).toBeNull();
    expect(container.querySelector('.app-site-main-navigation')).toBeNull();
    expect(screen.queryByRole('navigation', { name: '网站功能导航' })).toBeNull();

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    expect(within(sidebar).getByRole('navigation', { name: '主要功能入口' })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: '会话' })).toBeTruthy();
    expect(within(sidebar).getByRole('menuitem', { name: /自动化任务/ })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: '应用商店' })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: /能力转化/ })).toBeTruthy();
    expect(within(sidebar).getByRole('menuitem', { name: /知识库/ })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: /记忆/ })).toBeTruthy();
    expect(within(sidebar).getByRole('link', { name: /通知中心/ })).toBeTruthy();
    expect(within(sidebar).queryByRole('link', { name: '帮助中心' })).toBeNull();
    expect(within(sidebar).getByRole('button', { name: '张小明，账户菜单' })).toBeTruthy();
    expect(
      within(header as HTMLElement).queryByRole('button', { name: '张小明，账户菜单' })
    ).toBeNull();

    fireEvent.click(within(sidebar).getByRole('button', { name: '张小明，账户菜单' }));
    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).getByRole('link', { name: '帮助中心' }).getAttribute('href')).toBe(
      '/docs/'
    );
    expect(within(card).getByRole('link', { name: '通知中心' }).getAttribute('href')).toBe(
      '/notifications'
    );

    expect(container.querySelector('.app-site-shell-workspace')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-deck-home')).toBeTruthy();
    expect(container.querySelector('.app-header-topbar-deck-home')).toBeTruthy();
    expect(container.querySelector('.app-site-content-workspace')).toBeTruthy();
  });

  it('starts a new session from the recent-session heading plus', async () => {
    function CollaborationRailChild() {
      const frame = useAppFrame();
      const registerCollaborationRail = frame?.registerCollaborationRail;
      const registerCollaborationRailHeadingActions =
        frame?.registerCollaborationRailHeadingActions;
      useEffect(() => {
        if (!registerCollaborationRail) return undefined;
        registerCollaborationRail(<div>history items</div>);
        registerCollaborationRailHeadingActions?.(
          <button type="button" aria-label="会话分组">
            group
          </button>
        );
        return () => {
          registerCollaborationRailHeadingActions?.(null);
          registerCollaborationRail(null);
        };
      }, [registerCollaborationRail, registerCollaborationRailHeadingActions]);
      return <div>Deck child</div>;
    }

    renderWithQueries(
      <AntdApp>
        <MemoryRouter initialEntries={['/?cid=collaboration-1']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<CollaborationRailChild />} />
              <Route path="/session" element={<div>session-entry-probe</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    fireEvent.click(within(sidebar).getByRole('button', { name: '展开侧栏' }));
    const heading = (await within(sidebar).findByRole('heading', { name: '最近会话' })).closest(
      '.app-app-sidebar-collaborations-heading'
    ) as HTMLElement;
    expect(heading).toBeTruthy();
    const headingActions = within(heading)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));
    expect(headingActions).toEqual(['会话分组', '新会话']);
    fireEvent.click(within(sidebar).getByRole('button', { name: '新会话' }));
    expect(await screen.findByText('session-entry-probe')).toBeTruthy();
  });

  it('starts a new session from the sidebar entry while a collaboration route is open', async () => {
    function CollaborationRailChild() {
      const frame = useAppFrame();
      const registerCollaborationRail = frame?.registerCollaborationRail;
      useEffect(() => {
        if (!registerCollaborationRail) return undefined;
        registerCollaborationRail(<div>history items</div>);
        return () => {
          registerCollaborationRail(null);
        };
      }, [registerCollaborationRail]);
      return <div>Deck child</div>;
    }

    renderWithQueries(
      <AntdApp>
        <MemoryRouter initialEntries={['/?cid=collaboration-1']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<CollaborationRailChild />} />
              <Route path="/session" element={<div>session-entry-probe</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    fireEvent.click(within(sidebar).getByRole('menuitem', { name: /会话/ }));
    expect(await screen.findByText('session-entry-probe')).toBeTruthy();
  });

  it('returns to the desktop from the sidebar logo without starting a new collaboration', async () => {
    const startNewCollaboration = vi.fn();

    function CollaborationRailChild() {
      const frame = useAppFrame();
      const registerCollaborationRail = frame?.registerCollaborationRail;
      const registerNewCollaboration = frame?.registerNewCollaboration;
      useEffect(() => {
        if (!registerCollaborationRail || !registerNewCollaboration) return undefined;
        registerCollaborationRail(<div>history items</div>);
        registerNewCollaboration(startNewCollaboration);
        return () => {
          registerNewCollaboration(undefined);
          registerCollaborationRail(null);
        };
      }, [registerCollaborationRail, registerNewCollaboration]);
      return <div>Deck child</div>;
    }

    const { container } = renderWithQueries(
      <AntdApp>
        <MemoryRouter initialEntries={['/?cid=collaboration-1']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<CollaborationRailChild />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    fireEvent.click(container.querySelector('.app-app-sidebar-logo') as HTMLAnchorElement);
    expect(startNewCollaboration).not.toHaveBeenCalled();
    expect(container.querySelector('.app-site-shell-os-desktop')).toBeTruthy();
  });

  it('opens personal center and documentation from the account card', async () => {
    renderAt('/market/agents');

    expect(screen.getByText('智能体 child')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '网站功能导航' })).toBeNull();
    expect(screen.queryByRole('link', { name: '个人中心' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^通知/ })).toBeNull();
    expect(document.querySelector('.app-floating-feedback')).toBeNull();

    fireEvent.click(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('button', {
        name: '张小明，账户菜单'
      })
    );

    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).getByText('费用 · 已用 / 额度')).toBeTruthy();
    // 额度必须按租户结算周期读取：不传自然月，由后端解析当前账期。
    expect(sharedMock.useAccountQuotas).toHaveBeenCalledWith({
      retry: false,
      staleTime: 60_000
    });
    expect(within(card).getByText('￥12.50 / ￥100.00')).toBeTruthy();
    expect(within(card).getAllByRole('progressbar')[0]).toBeTruthy();
    expect(within(card).getByRole('link', { name: '张小明，个人中心' }).getAttribute('href')).toBe(
      '/profile'
    );
    expect(within(card).getByRole('link', { name: '费用账单' }).getAttribute('href')).toBe(
      '/profile/billing'
    );
    expect(within(card).getByRole('link', { name: 'API Keys' }).getAttribute('href')).toBe(
      '/profile/api-keys'
    );
    expect(within(card).getByRole('link', { name: '帮助中心' }).getAttribute('href')).toBe(
      '/docs/'
    );
    expect(within(card).getByRole('button', { name: '功能反馈' })).toBeTruthy();
    expect(within(card).queryByRole('link', { name: '概览' })).toBeNull();
    expect(within(card).queryByRole('link', { name: '模型偏好' })).toBeNull();
    expect(within(card).queryByRole('link', { name: '账号与安全' })).toBeNull();
    expect(within(card).queryByText('个人中心')).toBeNull();
    expect(document.querySelector('.app-header-user-meta')).toBeNull();
    expect(document.querySelector('.app-header-user-chevron')).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: '功能反馈' }));
    expect(await screen.findByText('扫码打开当前平台入口')).toBeTruthy();
  });

  it('labels the account card quota with the custom billing cycle range', async () => {
    sharedMock.useAccountQuotas.mockReturnValue({
      data: [
        {
          tenantId: 'tenant-a',
          tenantName: '测试企业',
          kind: 'organization',
          status: 'available',
          quota: {
            tenantId: 'tenant-a',
            subjectType: 'user',
            subjectId: 'u1',
            month: '2026-08',
            billingPeriod: {
              cycleDay: 6,
              key: '2026-08',
              start: '2026-08-06T00:00:00+08:00',
              end: '2026-09-06T00:00:00+08:00'
            },
            tokenLimit: 1_000_000,
            costLimitCents: 10_000,
            usedTokens: 120_000,
            usedCostCents: 1250
          }
        }
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn()
    });
    renderAt('/market/agents');

    fireEvent.click(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('button', {
        name: '张小明，账户菜单'
      })
    );

    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).getByText('账期 2026-08-06 ～ 2026-09-05')).toBeTruthy();
  });

  it('keeps the standard app sidebar on catalog pages and docs in the account card', async () => {
    const { container } = renderAt('/market/agents');

    expect(screen.queryByPlaceholderText('搜索智能体、能力或场景...')).toBeNull();
    expect(screen.queryByPlaceholderText('搜索产品文档...')).toBeNull();
    expect(screen.queryByPlaceholderText('搜索文档、模型…')).toBeNull();
    expect(container.querySelector('.app-global-search')).toBeNull();

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    const primaryNav = within(sidebar).getByRole('navigation', { name: '主要功能入口' });
    expect(within(sidebar).queryByText('功能')).toBeNull();
    expect(within(sidebar).queryByText('建设中')).toBeNull();
    expect(within(primaryNav).getByRole('link', { name: '会话' })).toBeTruthy();
    expect(within(primaryNav).getByRole('menuitem', { name: /自动化任务/ })).toBeTruthy();
    expect(within(primaryNav).getByRole('link', { name: '应用商店' })).toBeTruthy();
    expect(within(primaryNav).getByRole('link', { name: /能力转化/ })).toBeTruthy();
    expect(within(primaryNav).getByRole('menuitem', { name: /知识库/ })).toBeTruthy();
    expect(within(primaryNav).getByRole('link', { name: /记忆/ })).toBeTruthy();
    expect(within(primaryNav).getByRole('link', { name: /通知中心/ })).toBeTruthy();
    expect(within(primaryNav).queryByRole('link', { name: '帮助中心' })).toBeNull();
    expect(within(sidebar).queryByRole('link', { name: '模型' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: '辅助入口' })).toBeNull();

    expect(screen.queryByRole('navigation', { name: '网站功能导航' })).toBeNull();
    fireEvent.click(within(sidebar).getByRole('button', { name: '张小明，账户菜单' }));
    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).getByRole('link', { name: '帮助中心' }).getAttribute('href')).toBe(
      '/docs/'
    );
  });

  it('uses the desktop navigation instead of a second floating workspace menu', () => {
    renderWithQueries(
      <AntdApp>
        <DesktopWindowProvider
          value={{ embedded: true, setCloseWarning: vi.fn(), preservesDestination: () => false }}
        >
          <MemoryRouter initialEntries={['/workspace/install-1']}>
            <Routes>
              <Route element={<AppLayout />}>
                <Route path="/workspace/:id" element={<div>Embedded workspace</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </DesktopWindowProvider>
      </AntdApp>
    );
    expect(screen.getByText('Embedded workspace')).toBeTruthy();
    expect(screen.queryByRole('group', { name: '沙箱工作区控制' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开平台菜单' })).toBeNull();
  });

  it.each([
    ['/market/agent', '智能体编辑器'],
    ['/market/workflow', '工作流编辑器']
  ])('gives market authoring route %s a bounded workspace scroll chain', (path, label) => {
    const { container } = renderAt(path);

    expect(screen.getByText(label)).toBeTruthy();
    expect(container.querySelector('.app-site-shell-workspace')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-authoring-workspace')).toBeTruthy();
    expect(container.querySelector('.app-site-body-workspace')).toBeTruthy();
    expect(container.querySelector('.app-site-content-workspace')).toBeTruthy();
  });

  it.each([
    ['/market/agent', '智能体编辑器'],
    ['/market/workflow', '工作流编辑器'],
    ['/market/skill', '技能详情']
  ])('hides the business sidebar on focused market surface %s', (path, label) => {
    const { container } = renderAt(path);

    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '业务导航' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开导航菜单' })).toBeNull();
    expect(container.querySelector('.app-site-header')).toBeNull();
    expect(container.querySelector('.app-site-shell-with-sidebar')).toBeNull();
    expect(container.querySelector('.app-site-shell-focused-surface')).toBeTruthy();
  });

  it('keeps the business sidebar on market catalog pages', () => {
    renderAt('/market/agents');

    expect(screen.getByRole('complementary', { name: '业务导航' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '打开导航菜单' })).toBeTruthy();
  });

  it('keeps market catalogs on the normal document-scrolling shell', () => {
    const { container } = renderAt('/market/agents');

    expect(container.querySelector('.app-site-shell-workspace')).toBeNull();
    expect(container.querySelector('.app-site-shell-authoring-workspace')).toBeNull();
    expect(container.querySelector('.app-site-body-workspace')).toBeNull();
    expect(container.querySelector('.app-site-content-workspace')).toBeNull();
  });

  it('opens notification center as a user-layout page from the business sidebar', async () => {
    renderAt('/market');

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    fireEvent.click(within(sidebar).getByRole('link', { name: '通知中心' }));

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/notifications'));
    expect(screen.getByText('Notifications child')).toBeTruthy();
  });

  it('opens the business sidebar as a left pane from the header logo', async () => {
    const { container } = renderAt('/market/agents');

    const brandMenu = screen.getByRole('button', { name: '打开导航菜单' });
    expect(brandMenu.querySelector('.app-brand-logo')).toBeNull();
    expect(brandMenu.getAttribute('aria-controls')).toBe('app-app-sidebar');
    fireEvent.click(brandMenu);

    const sidebar = document.getElementById('app-app-sidebar');
    expect(sidebar).toBeTruthy();
    expect(sidebar?.className.includes('is-mobile-open')).toBe(true);
    expect(
      container.querySelector('.app-site-shell')?.className.includes('is-mobile-nav-open')
    ).toBe(true);
    expect(document.getElementById('app-mobile-nav-panel')).toBeNull();
    expect(within(sidebar as HTMLElement).getByRole('link', { name: '应用商店' })).toBeTruthy();
    expect(within(sidebar as HTMLElement).getByRole('link', { name: /记忆/ })).toBeTruthy();
    expect(within(sidebar as HTMLElement).getByRole('link', { name: /通知中心/ })).toBeTruthy();
    expect(
      within(sidebar as HTMLElement).getByRole('navigation', { name: '主要功能入口' })
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭导航菜单' })).toBeTruthy();
    expect(container.querySelector('.app-header-mobile-trigger')).toBeNull();

    fireEvent.click(within(sidebar as HTMLElement).getByRole('link', { name: '应用商店' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '打开导航菜单' }).getAttribute('aria-expanded')
      ).toBe('false')
    );
    expect(sidebar?.className.includes('is-mobile-open')).toBe(false);
  });

  it('locks the pushed conversation pane and closes from the dismiss veil', () => {
    const { container } = renderAt('/?prompt=');

    fireEvent.click(screen.getByRole('button', { name: '打开导航菜单' }));
    expect(document.getElementById('app-app-sidebar')?.className.includes('is-mobile-open')).toBe(
      true
    );
    expect(container.querySelector('.app-site-content')?.hasAttribute('inert')).toBe(true);
    expect(container.querySelector('.app-site-content')?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '关闭侧栏' }));
    expect(document.getElementById('app-app-sidebar')?.className.includes('is-mobile-open')).toBe(
      false
    );
    expect(container.querySelector('.app-site-content')?.hasAttribute('inert')).toBe(false);
  });

  it('opens collaboration defaults on the settings page from the sidebar', async () => {
    const persist = vi.fn();
    sharedMock.useUpdateUserTaskDefaults.mockReturnValue({
      mutate: persist,
      isPending: false
    });
    renderAt('/?prompt=');

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    const settingsLink = within(sidebar).getByRole('link', { name: '设置' });
    expect(settingsLink.getAttribute('href')).toBe('/settings');
    fireEvent.click(settingsLink);

    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/settings'));
    const page = await screen.findByRole('main', { name: '设置' });
    const settingsSidebar = screen.getByRole('complementary', { name: '设置导航' });
    const nav = await waitFor(() =>
      within(settingsSidebar).getByRole('navigation', { name: '设置分类' })
    );
    expect(screen.queryByRole('complementary', { name: '业务导航' })).toBeNull();
    expect(within(page).queryByRole('navigation', { name: '设置分类' })).toBeNull();
    expect(within(nav).getByRole('button', { name: '外观' }).getAttribute('aria-current')).toBe(
      'page'
    );
    fireEvent.click(within(nav).getByRole('button', { name: '任务偏好' }));
    const panel = within(page).getByRole('form', { name: '任务默认设置' });
    expect(screen.queryByRole('dialog', { name: '设置' })).toBeNull();
    expect(within(settingsSidebar).getByRole('button', { name: '返回应用' })).toBeTruthy();
    expect(within(panel).getByLabelText('默认模型')).toBeTruthy();

    fireEvent.click(within(panel).getByRole('radio', { name: /^请求批准$/ }));
    fireEvent.click(within(panel).getByRole('radio', { name: /^高$/ }));
    fireEvent.click(within(panel).getByRole('radio', { name: /^稳定$/ }));

    expect(
      (within(panel).getByRole('radio', { name: /^请求批准$/ }) as HTMLInputElement).checked
    ).toBe(true);
    expect(
      (within(panel).getByRole('radio', { name: /^帮我批准$/ }) as HTMLInputElement).checked
    ).toBe(false);
    expect((within(panel).getByRole('radio', { name: /^高$/ }) as HTMLInputElement).checked).toBe(
      true
    );
    expect((within(panel).getByRole('radio', { name: /^稳定$/ }) as HTMLInputElement).checked).toBe(
      true
    );

    expect(
      JSON.parse(window.localStorage.getItem(userTaskDefaultsStorageKey) ?? '{}')
    ).toMatchObject({
      permission: 'always_ask',
      thinking: 'high',
      speed: 'stable'
    });
    // Execution preferences are local; the retired server defaults API is not written.
    expect(persist).not.toHaveBeenCalled();
  });

  it('exposes advanced settings and the unified personal and cross-surface sections', async () => {
    renderAt('/settings');

    const page = await screen.findByRole('main', { name: '设置' });
    const sidebar = screen.getByRole('complementary', { name: '设置导航' });
    const nav = await waitFor(() => within(sidebar).getByRole('navigation', { name: '设置分类' }));
    expect(within(page).queryByRole('heading', { name: '任务偏好' })).toBeNull();
    expect(within(page).queryByRole('navigation', { name: '设置分类' })).toBeNull();
    expect(within(nav).queryByRole('button', { name: '主页' })).toBeNull();
    const expectedSections = [
      '能力与授权',
      '外观',
      '任务偏好',
      '决策',
      '性能与存储',
      '语音输入',
      '账号与安全',
      '关于'
    ];
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual([...expectedSections.slice(0, -1), '高级设置', expectedSections.at(-1)]);
    for (const label of expectedSections) {
      expect(within(nav).getByRole('button', { name: label })).toBeTruthy();
    }
    expect(within(nav).getByRole('button', { name: '外观' }).getAttribute('aria-current')).toBe(
      'page'
    );

    fireEvent.click(within(nav).getByRole('button', { name: '外观' }));

    expect(within(page).getByText('界面语言')).toBeTruthy();
    expect(within(page).getAllByRole('button', { name: /跟随系统|明亮|暗色/ }).length).toBe(5);
    expect(within(page).getByRole('region', { name: '应用风格' })).toBeTruthy();
    expect(within(nav).queryByRole('button', { name: '插件' })).toBeNull();

    fireEvent.click(within(nav).getByRole('button', { name: '账号与安全' }));
    expect(within(page).getByText('张小明')).toBeTruthy();
    expect(within(page).getAllByText('zhangxiaoming@example.test').length).toBeGreaterThan(0);
    expect(within(page).queryByRole('form', { name: '修改密码' })).toBeNull();
    fireEvent.click(within(page).getByRole('button', { name: '修改密码' }));
    expect(within(page).getByRole('form', { name: '修改密码' })).toBeTruthy();
    expect(within(page).queryByRole('link', { name: /个人中心/ })).toBeNull();
    expect(within(page).queryByRole('link', { name: /Token 用量/ })).toBeNull();
    expect(within(page).getByRole('button', { name: /退出登录/ })).toBeTruthy();

    fireEvent.click(within(nav).getByRole('button', { name: '关于' }));
    const about = within(page).getByRole('region', { name: '关于' });
    expect(within(about).getByText('KeeCo')).toBeTruthy();
    expect(within(about).queryByText('让 AI 做过的事情算数。')).toBeNull();
    expect(within(about).queryByText('边界')).toBeNull();
    expect(within(about).getByRole('link', { name: '产品文档' }).getAttribute('href')).toBe(
      '/docs/app/'
    );
    expect(within(about).getByRole('link', { name: '更新记录' }).getAttribute('href')).toBe(
      '/docs/app/changelog'
    );
  });

  it.each(['/settings?section=overview', '/settings?section=home', '/settings?section=invalid'])(
    'opens appearance for the retired or unknown settings route %s',
    async (path) => {
      renderAt(path);
      const nav = await screen.findByRole('navigation', { name: '设置分类' });
      expect(within(nav).getByRole('button', { name: '外观' }).getAttribute('aria-current')).toBe(
        'page'
      );
      expect(within(nav).queryByRole('button', { name: '主页' })).toBeNull();
    }
  );

  it('persists message append mode and restores it when returning to advanced settings', async () => {
    renderAt('/settings?section=advanced');
    const nav = await screen.findByRole('navigation', { name: '设置分类' });
    const immediate = screen.getByRole('radio', { name: '立即追加' });
    fireEvent.click(immediate);
    expect(immediate).toHaveProperty('checked', true);
    fireEvent.click(within(nav).getByRole('button', { name: '关于' }));
    fireEvent.click(within(nav).getByRole('button', { name: '高级设置' }));
    expect(screen.getByRole('radio', { name: '立即追加' })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('radio', { name: '排队处理' }));
    expect(screen.getByRole('radio', { name: '排队处理' })).toHaveProperty('checked', true);
  });

  it('returns from the settings sidebar to the previous app surface', async () => {
    renderAt('/market/agents');

    fireEvent.click(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('link', {
        name: '设置'
      })
    );
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/settings'));

    fireEvent.click(screen.getByRole('button', { name: '返回应用' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/market/agents'));
    expect(screen.getByRole('complementary', { name: '业务导航' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '设置导航' })).toBeNull();
    expect(screen.getByText('智能体 child')).toBeTruthy();
  });

  it.each(['/?cid=collaboration-1', '/agent?id=agent-1&cid=collaboration-1'])(
    'starts %s with an accessible collapsed system menu before opening a document',
    (path) => {
      window.localStorage.setItem('tlaic.app.sidebar-collapsed', '0');
      renderAt(path);

      const sidebar = screen.getByRole('complementary', { name: '业务导航' });
      expect(sidebar.classList.contains('is-collapsed')).toBe(true);
      expect(within(sidebar).getByRole('button', { name: '搜索' })).toBeTruthy();
      expect(within(sidebar).getByRole('link', { name: '设置' })).toBeTruthy();
      expect(window.localStorage.getItem('tlaic.app.sidebar-collapsed')).toBe('0');

      fireEvent.click(within(sidebar).getByRole('button', { name: '展开侧栏' }));
      expect(sidebar.classList.contains('is-collapsed')).toBe(false);
    }
  );

  it('folds on entering each collaboration and preserves manual expansion within it', () => {
    function NavigationControls() {
      const navigate = useNavigate();
      return (
        <>
          <button onClick={() => navigate('/?cid=first')}>First collaboration</button>
          <button onClick={() => navigate('/?cid=first&tab=results')}>Change tab</button>
          <button onClick={() => navigate('/?cid=second')}>Second collaboration</button>
          <button onClick={() => navigate('/market')}>Leave collaboration</button>
        </>
      );
    }

    window.localStorage.setItem('tlaic.app.sidebar-collapsed', '0');
    renderWithQueries(
      <AntdApp>
        <MemoryRouter initialEntries={['/market']}>
          <NavigationControls />
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="*" element={<div>Page child</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    expect(sidebar.classList.contains('is-collapsed')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'First collaboration' }));
    expect(sidebar.classList.contains('is-collapsed')).toBe(true);
    fireEvent.click(within(sidebar).getByRole('button', { name: '展开侧栏' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change tab' }));
    expect(sidebar.classList.contains('is-collapsed')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Second collaboration' }));
    expect(sidebar.classList.contains('is-collapsed')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Leave collaboration' }));
    expect(sidebar.classList.contains('is-collapsed')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'First collaboration' }));
    expect(sidebar.classList.contains('is-collapsed')).toBe(true);
  });

  it('collapses and expands the standard app sidebar', () => {
    renderAt('/market/agents');

    const sidebar = screen.getByRole('complementary', { name: '业务导航' });
    expect(sidebar.className.includes('is-collapsed')).toBe(false);
    expect(sidebar.querySelector('.app-app-sidebar-lockup-light')?.getAttribute('src')).toBe(
      '/logo.svg'
    );
    expect(sidebar.querySelector('.app-app-sidebar-lockup-dark')?.getAttribute('src')).toBe(
      '/logo-dark.svg'
    );
    expect(sidebar.querySelector('.app-app-sidebar-mark')).toBeNull();
    expect(within(sidebar).getByRole('button', { name: '搜索' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '折叠侧栏' }));
    expect(sidebar.className.includes('is-collapsed')).toBe(true);
    expect(window.localStorage.getItem('tlaic.app.sidebar-collapsed')).toBe('1');
    expect(sidebar.querySelector('.app-app-sidebar-lockup')).toBeNull();
    expect(sidebar.querySelector('.app-app-sidebar-mark')?.getAttribute('src') ?? '').toMatch(
      /keeco\.png/
    );
    expect(within(sidebar).getByRole('button', { name: '搜索' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }));
    expect(sidebar.className.includes('is-collapsed')).toBe(false);
    expect(window.localStorage.getItem('tlaic.app.sidebar-collapsed')).toBe('0');
    expect(within(sidebar).getByRole('button', { name: '搜索' })).toBeTruthy();
  });

  it('does not offer management entries when the signed-in user only has the app role', async () => {
    const activateLogin = vi.fn(() => new Promise(() => {}));
    sharedMock.useAuth.mockReturnValue({
      ...sharedMock.useAuth(),
      activateLogin
    });

    renderAt('/market');

    expect(screen.queryByRole('navigation', { name: '网站功能导航' })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('button', {
        name: '张小明，账户菜单'
      })
    );
    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).queryByRole('button', { name: '控制台' })).toBeNull();
    expect(within(card).queryByRole('button', { name: '平台管理' })).toBeNull();
    expect(activateLogin).not.toHaveBeenCalled();
  });

  it.each(['application', 'web'] as const)(
    'limits management entries to the Web account card (%s)',
    async (productSurface) => {
      const activateLogin = vi.fn();
      sharedMock.useAuth.mockReturnValue({
        ...sharedMock.useAuth(),
        user: {
          ...sharedMock.useAuth().user,
          roles: ['member', 'tenant_admin', 'system_admin'],
          productSurface
        },
        activateLogin
      });

      renderAt('/market');

      expect(screen.queryByRole('navigation', { name: '网站功能导航' })).toBeNull();
      fireEvent.click(
        within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('button', {
          name: '张小明，账户菜单'
        })
      );
      const card = await screen.findByLabelText(/^账户菜单$/);
      expect(Boolean(within(card).queryByRole('button', { name: '控制台' }))).toBe(
        productSurface === 'web'
      );
      expect(Boolean(within(card).queryByRole('button', { name: '平台管理' }))).toBe(
        productSurface === 'web'
      );
      expect(activateLogin).not.toHaveBeenCalled();
    }
  );

  it('closes the logout confirmation dialog after confirming sign-out', async () => {
    const logout = vi.fn();
    sharedMock.useAuth.mockReturnValue({
      ...sharedMock.useAuth(),
      logout
    });

    renderAt('/market');

    fireEvent.click(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByRole('button', {
        name: '张小明，账户菜单'
      })
    );
    const card = await screen.findByLabelText(/^账户菜单$/);
    fireEvent.click(within(card).getByRole('button', { name: '退出登录' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('确定退出当前账号吗？')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: /退\s*出/ }));

    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
    // jsdom never fires the closing animation's end event, so a closed antd
    // Modal keeps its DOM node; the zoom-leave motion class is the observable
    // closing state (without the fix the modal stays fully open).
    await waitFor(() =>
      expect(document.querySelector('.ant-modal')?.className.includes('ant-zoom-leave')).toBe(true)
    );
  });

  it.each([
    '/workspace/install-1',
    '/workspace/install-1/ui',
    '/workspace/install-2',
    '/workspace/install-2/ui'
  ])('moves the platform header into a side menu on sandbox workspace route %s', (path) => {
    const { container } = renderAt(path);

    expect(container.querySelector('.app-site-header')).toBeNull();
    expect(container.querySelector('.app-site-shell-sandbox-workspace')).toBeTruthy();
    expect(container.querySelector('.app-sandbox-control-group')).toBeTruthy();
    expect(screen.getByRole('button', { name: '打开平台菜单' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '张小明，账户菜单' })).toBeTruthy();
  });

  it('keeps the homepage visible for guests and shows an unsigned login chip', () => {
    sharedMock.useAuth.mockReturnValue({
      user: null,
      status: 'unauthenticated',
      activateLogin: vi.fn(),
      logout: vi.fn(),
      login: vi.fn(),
      completeExternalLogin: vi.fn(),
      refreshUser: vi.fn()
    });

    const { container } = renderAt('/?prompt=');

    expect(screen.getByText('Deck child')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-deck-home')).toBeTruthy();
    expect(screen.getByRole('button', { name: '未登录' })).toBeTruthy();
    expect(
      within(screen.getByRole('complementary', { name: '业务导航' })).getByText('登录')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '张小明，账户菜单' })).toBeNull();
  });

  it('uses the same Deck shell for /?cid= as the root page', () => {
    const { container } = renderAt('/?cid=3d2f1c4a-8b90-4e11-a222-b333c444d555');

    expect(screen.getByText('Deck child')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-deck-home')).toBeTruthy();
    expect(container.querySelector('.app-header-topbar-deck-home')).toBeTruthy();
    expect(screen.getByRole('complementary', { name: '业务导航' })).toBeTruthy();
  });

  it('uses the same Deck shell for /agent as the root page', () => {
    const { container } = renderAt('/agent');

    expect(screen.getByText('Agent child')).toBeTruthy();
    expect(container.querySelector('.app-site-header')).toBeTruthy();
    expect(container.querySelector('.app-site-shell-sandbox-workspace')).toBeNull();
    expect(screen.queryByRole('button', { name: '打开平台菜单' })).toBeNull();
    expect(container.querySelector('.app-site-shell-deck-home')).toBeTruthy();
    expect(container.querySelector('.app-header-topbar-deck-home')).toBeTruthy();
    expect(screen.getByRole('complementary', { name: '业务导航' })).toBeTruthy();

    const header = container.querySelector('.app-site-header');
    expect(
      within(header as HTMLElement).queryByRole('navigation', { name: '主要功能入口' })
    ).toBeNull();
    expect(
      within(header as HTMLElement).queryByRole('navigation', { name: '辅助入口' })
    ).toBeNull();
  });

  it('opens the sandbox platform menu and closes it after navigation', async () => {
    const { container } = renderAt('/workspace/install-1');
    const trigger = screen.getByRole('button', { name: '打开平台菜单' });

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const drawer = await screen.findByRole('dialog', { name: '平台菜单' });
    fireEvent.click(within(drawer).getByRole('link', { name: '应用商店' }));

    expect(await screen.findByText('智能体 child')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('.app-sandbox-control-group')).toBeNull());
    expect(container.querySelector('.app-site-header')).toBeTruthy();
  });

  it('renders the sandbox menu as an unmasked navigation-only sidebar', async () => {
    renderAt('/workspace/install-2');

    fireEvent.click(screen.getByRole('button', { name: '打开平台菜单' }));

    const sidebar = await screen.findByRole('dialog', { name: '平台菜单' });
    const navigation = within(sidebar).getByRole('navigation', { name: '平台菜单' });
    expect(within(navigation).getByRole('link', { name: '应用商店' })).toBeTruthy();
    expect(within(navigation).queryByRole('link', { name: '模型' })).toBeNull();
    expect(within(sidebar).queryByRole('link', { name: 'KeeCo' })).toBeNull();
    expect(within(sidebar).queryByPlaceholderText('搜索智能体、能力或场景...')).toBeNull();
    expect(within(sidebar).queryByRole('button', { name: /^通知/ })).toBeNull();
    expect(within(sidebar).queryByRole('link', { name: '个人中心' })).toBeNull();
    expect(document.querySelector('.app-sandbox-header-drawer .ant-drawer-mask')).toBeNull();
  });

  it('opens the existing account card from the sandbox control group', async () => {
    renderAt('/workspace/install-2');

    fireEvent.click(screen.getByRole('button', { name: '张小明，账户菜单' }));

    const card = await screen.findByLabelText(/^账户菜单$/);
    expect(within(card).getByText('费用 · 已用 / 额度')).toBeTruthy();
    expect(within(card).getByRole('link', { name: '张小明，个人中心' })).toBeTruthy();
    expect(within(card).getByRole('button', { name: '功能反馈' })).toBeTruthy();
  });

  it('keeps the sandbox menu drawer and account popover mutually exclusive', async () => {
    renderAt('/workspace/install-2');
    const accountButton = screen.getByRole('button', { name: '张小明，账户菜单' });
    fireEvent.click(accountButton);
    expect(await screen.findByLabelText(/^账户菜单$/)).toBeTruthy();

    const menuButton = screen.getByRole('button', { name: '打开平台菜单' });
    fireEvent.pointerDown(menuButton, { button: 0, clientY: 280, pointerId: 3 });
    fireEvent.pointerUp(menuButton, { clientY: 280, pointerId: 3 });
    fireEvent.click(menuButton);

    await waitFor(() => expect(accountButton.getAttribute('aria-expanded')).toBe('false'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('drags the sandbox menu trigger vertically, persists it, and suppresses the drag click', async () => {
    const { container } = renderAt('/workspace/install-1');
    const group = container.querySelector('.app-sandbox-control-group') as HTMLElement;
    const trigger = screen.getByRole('button', { name: '打开平台菜单' });

    await waitFor(() => expect(group.style.top).not.toBe(''));
    fireEvent.pointerDown(trigger, { button: 0, clientX: 20, clientY: 360, pointerId: 1 });
    fireEvent.pointerMove(trigger, { clientX: 260, clientY: -1000, pointerId: 1 });
    fireEvent.pointerUp(trigger, { clientX: 260, clientY: -1000, pointerId: 1 });
    fireEvent.click(trigger);
    await act(async () => undefined);

    expect(group.style.top).toBe('16px');
    expect(Number(window.localStorage.getItem(sandboxMenuVerticalPositionStorageKey))).toBe(0);
    expect(container.querySelector('.app-sandbox-control-group-dragging')).toBeNull();
    expect(screen.queryByRole('dialog', { name: '平台菜单' })).toBeNull();
  });

  it('drags from the sandbox account action without opening the account card', async () => {
    const { container } = renderAt('/workspace/install-2');
    const group = container.querySelector('.app-sandbox-control-group') as HTMLElement;
    const accountButton = screen.getByRole('button', { name: '张小明，账户菜单' });

    await waitFor(() => expect(group.style.top).not.toBe(''));
    fireEvent.pointerDown(accountButton, { button: 0, clientY: 360, pointerId: 2 });
    fireEvent.pointerMove(accountButton, { clientY: 440, pointerId: 2 });
    fireEvent.pointerUp(accountButton, { clientY: 440, pointerId: 2 });
    fireEvent.click(accountButton);
    await act(async () => undefined);

    expect(group.style.top).toBe('355px');
    expect(screen.queryByLabelText('账户菜单')).toBeNull();
  });

  it('restores the sandbox menu trigger position and supports keyboard adjustment', async () => {
    window.localStorage.setItem(sandboxMenuVerticalPositionStorageKey, '0.5');
    const { container } = renderAt('/workspace/install-1');
    const group = container.querySelector('.app-sandbox-control-group') as HTMLElement;
    const trigger = screen.getByRole('button', { name: '打开平台菜单' });

    await waitFor(() => expect(group.style.top).toBe('376px'));
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });

    expect(group.style.top).toBe('360px');
    expect(Number(window.localStorage.getItem(sandboxMenuVerticalPositionStorageKey))).toBeLessThan(
      0.5
    );
  });
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}
