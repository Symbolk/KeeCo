import { selectOption } from '../../shared/test/selectOption';
import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MarketPage from './MarketPage';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';
import type {
  AgentCatalogView,
  AgentLaunchContext,
  AgentLaunchResult,
  TenantSkillView,
  Workflow
} from '@keeco/shared/api';

const nativeHost = vi.hoisted(() => ({ enabled: false }));
const hostFeatures = vi.hoisted(() => ({ unavailable: [] as string[] }));
vi.mock('@keeco/shared/host/useHostFeature', () => ({
  useHostFeature: (feature: string) => !hostFeatures.unavailable.includes(feature)
}));
vi.mock('../../shared/host/hostBridge', () => ({
  readHostBridge: () => (nativeHost.enabled ? {} : null)
}));
vi.mock('../../shared/hooks/useExternalAgents', () => ({
  useExternalAgents: () => ({
    data: {
      agents: [
        {
          provider: 'codex',
          name: 'Codex',
          aliases: ['codex'],
          installed: true,
          message: 'private connection detail'
        },
        {
          provider: 'opencode',
          name: 'OpenCode',
          aliases: ['opencode'],
          installed: false,
          message: 'not installed detail'
        }
      ]
    },
    loading: false,
    refresh: vi.fn()
  })
}));
afterEach(() => {
  nativeHost.enabled = false;
});

const authMock = vi.hoisted(() => ({
  status: 'authenticated',
  requestLogin: vi.fn(),
  permissions: null as string[] | null,
  roles: ['tenant_admin'] as string[]
}));

const sharedMock = vi.hoisted(() => ({
  useAgentCatalog: vi.fn(),
  useLaunchAgent: vi.fn(),
  useSelfSkills: vi.fn(),
  useSelfSkillRevision: vi.fn(),
  useSelfWorkflows: vi.fn(),
  useCreateWorkflow: vi.fn()
}));

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: authMock.status,
      user: authMock.status === 'authenticated' ? { name: 'Tester', tenantId: 'tenant-a' } : null
    }),
    useCurrentUser: () =>
      authMock.status === 'authenticated'
        ? {
            id: 'u1',
            name: 'Tester',
            email: 'tester@example.com',
            roles: authMock.roles as never
          }
        : null,
    hasPermission: (roles: string[], perm: string) =>
      authMock.permissions
        ? authMock.permissions.includes(perm)
        : actual.hasPermission(roles as never, perm as never),
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: authMock.requestLogin,
      closeLogin: vi.fn()
    })
  };
});

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useAgentCatalog: sharedMock.useAgentCatalog,
    useLaunchAgent: sharedMock.useLaunchAgent,
    useSelfSkills: sharedMock.useSelfSkills,
    useSelfSkillRevision: sharedMock.useSelfSkillRevision,
    useSelfWorkflows: sharedMock.useSelfWorkflows,
    useCreateWorkflow: sharedMock.useCreateWorkflow
  };
});

vi.mock('@keeco/components/advanced', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/components/advanced')>();
  return {
    ...actual,
    OpenSkillImportDrawer: ({ open }: { open: boolean }) =>
      open ? <div aria-label="导入开源技能抽屉" /> : null
  };
});

vi.mock('@keeco/shared/pluginMarket', () => ({
  EnterpriseCatalogSurface: ({ tenantId }: { tenantId: string }) => (
    <section aria-label="插件目录" data-tenant-id={tenantId} data-mode="library" />
  )
}));

vi.mock('./MaasPage', () => ({
  default: ({ embedded = false }: { embedded?: boolean }) => (
    <section aria-label="模型目录" data-embedded={embedded ? 'true' : 'false'} />
  )
}));

const tlClawAgent = agentView({
  id: 'ta-tlclaw',
  key: 'tl_claw',
  name: 'TL-Claw',
  plugin: 'enterprise',
  department: 'platform',
  listTags: ['official', 'popular']
});

const customAgent = agentView({
  id: 'ta-custom',
  key: 'custom_worker',
  name: 'Custom Worker',
  plugin: 'custom-plugin',
  department: 'custom-department',
  listTags: ['selfBuilt']
});

const baseAgent = agentView({
  id: '8739e4ffd940',
  tenantAgentId: '8739e4ffd940',
  agentDefinitionId: 'authoring-agent-1',
  key: 'base_agent',
  name: 'BaseAgent',
  launchMode: 'internal_route',
  launchRoute: '/agent',
  launchQuery: { id: '8739e4ffd940' },
  runtimeProvider: 'builtin_page',
  runtimeClass: 'internal-page',
  listTags: ['mine'],
  source: 'tenant_custom'
});

describe('MarketPage', () => {
  it('shows native and installed external agents together and keeps one search across views', () => {
    nativeHost.enabled = true;
    renderPage('/market/agents');
    expect(screen.getByRole('tab', { name: '已安装' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByText('BaseAgent').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Codex，已安装')).toBeTruthy();
    expect(screen.queryByText('OpenCode')).toBeNull();
    expect(screen.getAllByRole('searchbox')).toHaveLength(1);
    expect(screen.getByText('调用状态未检查')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
    expect(screen.getByText('OpenCode')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索智能体' }), { target: { value: 'Codex' } });
    fireEvent.click(screen.getByRole('tab', { name: '已安装' }));
    expect((screen.getByRole('searchbox', { name: '搜索智能体' }) as HTMLInputElement).value).toBe('Codex');
    expect(screen.getByLabelText('Codex，已安装')).toBeTruthy();
    expect(screen.queryByText('OpenCode')).toBeNull();
    expect(screen.getByTestId('location').textContent).toContain('keyword=Codex');
  });
  it('does not show desktop inventory when the authenticated host does not offer external agents', () => {
    nativeHost.enabled = true;
    hostFeatures.unavailable = ['externalAgents'];
    renderPage('/market/agents');
    expect(screen.queryByRole('region', { name: '本地智能体' })).toBeNull();
    expect(screen.getAllByText('BaseAgent').length).toBeGreaterThan(0);
  });
  it('shows only native agent icons, names and installation state in the local category', () => {
    nativeHost.enabled = true;
    renderPage('/market/agents?tab=local');
    const list = screen.getByRole('region', { name: '本地智能体' });
    expect(within(list).getByLabelText('Codex，已安装')).toBeTruthy();
    expect(within(list).getByRole('button', { name: /Codex/ })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(list).getByText('OpenCode')).toBeTruthy();
    expect(within(list).getByText('未安装')).toBeTruthy();
    expect(list.querySelectorAll('img')).toHaveLength(2);
    expect(screen.queryByText('private connection detail')).toBeNull();
    expect(screen.queryByText('连接与模型选项')).toBeNull();
    expect(screen.queryByText('前往能力与授权')).toBeNull();
  });
  const launchMutate = vi.fn<() => Promise<AgentLaunchResult>>();

  beforeEach(() => {
    hostFeatures.unavailable = [];
    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.stubGlobal('getComputedStyle', (element: Element) => getComputedStyle(element));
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

    authMock.status = 'authenticated';
    authMock.requestLogin.mockReset();
    authMock.permissions = null;
    authMock.roles = ['tenant_admin'];
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );

    const agents = [baseAgent, tlClawAgent, customAgent];
    sharedMock.useAgentCatalog.mockImplementation((search?: string) => {
      const keyword = (search ?? '').trim().toLowerCase();
      const filtered =
        keyword.length === 0
          ? agents
          : agents.filter((agent) =>
              [agent.name, agent.subtitle, agent.description, ...(agent.tags ?? [])]
                .join(' ')
                .toLowerCase()
                .includes(keyword)
            );
      return {
        data: filtered,
        isLoading: false,
        isFetching: false,
        error: null,
        refetch: vi.fn().mockResolvedValue({ data: filtered })
      };
    });
    launchMutate.mockResolvedValue({
      requestId: 'req-1',
      agentId: 'agtTlClaw001',
      installationId: 'ta-tlclaw',
      targetId: 'ta-tlclaw',
      targetKind: 'installation',
      launchMode: 'internal_route',
      targetUrl: '/agent-runtime',
      routePath: '/agent-runtime',
      context: launchContext({
        agentId: 'agtTlClaw001',
        installationId: 'ta-tlclaw'
      }),
      status: 'ready'
    });
    sharedMock.useLaunchAgent.mockReturnValue({
      mutateAsync: launchMutate,
      isPending: false
    });
    sharedMock.useSelfSkills.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useSelfSkillRevision.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null
    });
    sharedMock.useSelfWorkflows.mockReturnValue({
      data: [
        {
          id: 'wf-1',
          name: '报销审批流',
          description: '按制度自动审批报销',
          version: 2,
          releaseStatus: 'stable',
          graph: { nodeCount: 4, kinds: [] },
          updatedAt: '2026-08-01T10:00:00Z'
        }
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useCreateWorkflow.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not restore the retired overview through an old explore query', () => {
    renderPage('/market/plugins?view=explore');
    expect(screen.queryByRole('heading', { name: '应用目录' })).toBeNull();
    expect(screen.getByLabelText('插件目录')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/market/plugins?view=explore');
  });

  it('keeps the agent directory as a full-width list with shared search and filters', () => {
    const { container } = renderPage();

    expect(screen.getByRole('searchbox', { name: '搜索智能体' })).toBeTruthy();
    expect(
      container.querySelector('.market-page')?.classList.contains('workspace-market-shell')
    ).toBe(true);
    expect(screen.queryByText('我的')).toBeNull();
    expect(screen.queryByRole('heading', { name: '我创建的' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '发现更多' })).toBeNull();
    expect(screen.queryByRole('button', { name: '创建智能体' })).toBeNull();
    expect(screen.queryByRole('button', { name: '能力需求反馈' })).toBeNull();
    expect(screen.getByRole('button', { name: '创建' })).toBeTruthy();
    expect(screen.getByLabelText('智能体标签')).toBeTruthy();
    expect(container.querySelector('.workspace-market-page .resource-content')).toBeTruthy();
    expect(screen.getByRole('option', { name: '全部' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '热门' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '我的' })).toBeNull();
    expect(screen.getAllByText('BaseAgent').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Custom Worker').length).toBeGreaterThan(0);
    expect(screen.getAllByText('TL-Claw').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '智能体' }).getAttribute('aria-current')).toBe(
      'page'
    );
  });

  it('sorts agents and switches the shared catalog layout', async () => {
    const { container } = renderPage();
    const grid = container.querySelector('.market-agent-grid');

    expect(grid?.getAttribute('data-layout')).toBe('list');
    await selectOption(screen.getByRole('combobox', { name: '智能体目录排序' }), '名称排序');
    expect(
      Array.from(grid?.querySelectorAll('.catalog-item__title') ?? []).map(
        (item) => item.textContent
      )
    ).toEqual(['BaseAgent', 'Custom Worker', 'TL-Claw']);

    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(grid?.getAttribute('data-layout')).toBe('grid');
    expect(screen.getByRole('button', { name: '网格' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('restores browse choices from a shared URL and carries them to detail navigation', () => {
    const path = '/market/agents?keyword=Custom&tag=selfBuilt&sort=name&layout=grid';
    const { container } = renderPage(path);
    expect(screen.getByRole('searchbox', { name: '搜索智能体' })).toHaveProperty('value', 'Custom');
    expect(container.querySelector('.market-agent-grid')?.getAttribute('data-layout')).toBe('grid');
    expect(screen.queryByText('TL-Claw')).toBeNull();
    fireEvent.click(screen.getByText('Custom Worker'));
    expect(JSON.parse(screen.getByTestId('location-state').textContent ?? '{}')).toMatchObject({
      marketReturnTo: {
        pathname: '/market/agents',
        search: '?keyword=Custom&tag=selfBuilt&sort=name&layout=grid'
      }
    });
  });

  it('opens the catalog that matches the market path', () => {
    const { container } = renderPage('/market/skills');

    expect(screen.getByRole('button', { name: '技能' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('tab', { name: '已安装' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索技能名称或用途')).toBeTruthy();
    expect(container.querySelector('.core-module-catalog')).toBeNull();
    expect(container.querySelector('.panel')).toBeNull();
    expect(screen.queryByPlaceholderText('搜索名称、激活键或操作')).toBeNull();
    expect(screen.queryByText('我的')).toBeNull();
  });

  it('uses global catalog navigation without duplicating the category sidebar', () => {
    const { container } = renderPage('/market/skills', true);
    expect(screen.queryByRole('navigation', { name: '应用商店分类' })).toBeNull();
    expect(container.querySelector('.resource-sidebar')).toBeNull();
    expect(container.querySelector('.resource-explorer.without-sidebar')).toBeTruthy();
    expect(screen.getByRole('tab', { name: '已安装' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索技能名称或用途')).toBeTruthy();
    expect(screen.getByRole('button', { name: '导入开源技能' })).toBeTruthy();
  });

  it('renders the plugin library at its own market path', () => {
    renderPage('/market/plugins');

    expect(screen.getByRole('button', { name: '插件' }).getAttribute('aria-current')).toBe('page');
    expect(
      within(screen.getByRole('navigation', { name: '能力分类' }))
        .getAllByRole('button')
        .map((tab) => tab.textContent)
    ).toEqual(['插件', '技能', '智能体', '模型', '工作流']);
    expect(screen.getByLabelText('插件目录')).toBeTruthy();
    expect(screen.queryByText('BaseAgent')).toBeNull();
  });

  it('shows workflow catalog in its market tab', () => {
    const { container } = renderPage('/market/workflows');

    expect(screen.getByRole('button', { name: '工作流' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(screen.getByLabelText('工作流目录')).toBeTruthy();
    expect(screen.getByText('报销审批流')).toBeTruthy();
    expect(screen.getByText('4 个节点')).toBeTruthy();
    expect(screen.getByText('已发布')).toBeTruthy();
    expect(container.querySelector('.market-plugin-grid')?.getAttribute('data-layout')).toBe(
      'list'
    );
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(container.querySelector('.market-plugin-grid')?.getAttribute('data-layout')).toBe(
      'grid'
    );
    expect(sharedMock.useSelfWorkflows).toHaveBeenCalledWith({ enabled: true });
  });

  it('shows revoked publication as revoked rather than an unpublished draft', () => {
    sharedMock.useSelfWorkflows.mockReturnValue({ data: [workflowView({ releaseStatus: 'revoked' })], isLoading: false, error: null, refetch: vi.fn() });
    renderPage('/market/workflows');
    expect(screen.getByText('已撤销')).toBeTruthy();
    expect(screen.queryByText('未发布')).toBeNull();
  });

  it('shows authored workflow tags in the catalog filter and card', () => {
    sharedMock.useSelfWorkflows.mockReturnValue({
      data: [workflowView({ name: '报销审批流', tags: ['finance', 'approval'] })],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderPage('/market/workflows');

    expect(screen.getByRole('option', { name: 'finance' })).toBeTruthy();
    expect(screen.getByLabelText('报销审批流的标签').textContent).toContain('approval');
  });

  it('switches marketplace catalogs through tabs', async () => {
    renderPage('/market/plugins');

    fireEvent.click(screen.getByRole('button', { name: '技能' }));
    expect(await screen.findByRole('tab', { name: '已安装' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索技能名称或用途')).toBeTruthy();
    expect(screen.queryByText('我的')).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/market/skills');

    fireEvent.click(screen.getByRole('button', { name: '插件' }));
    expect(await screen.findByLabelText('插件目录')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/market/plugins');
  });

  it('keeps enabled agents visible when plugin or department is unknown', () => {
    renderPage();

    expect(screen.getAllByText('Custom Worker').length).toBeGreaterThan(0);
  });

  it('applies tag filters to the flat catalog', () => {
    renderPage();

    fireEvent.click(screen.getByRole('option', { name: '自研' }));

    expect(screen.getAllByText('BaseAgent').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Custom Worker').length).toBeGreaterThan(0);
    expect(screen.queryByText('TL-Claw')).toBeNull();
  });

  it('applies the marketplace search query to the agent list', () => {
    renderPage('/market/agents?keyword=Custom');

    expect(sharedMock.useAgentCatalog).toHaveBeenCalledWith(undefined, { enabled: true });
    expect(screen.getAllByText('Custom Worker').length).toBeGreaterThan(0);
    expect(screen.queryByText('TL-Claw')).toBeNull();
    expect(screen.queryByText('BaseAgent')).toBeNull();
    expect(screen.queryByRole('button', { name: '创建智能体' })).toBeNull();
  });

  it('shows a guest empty state instead of a load failure when unsigned', () => {
    authMock.status = 'unauthenticated';
    sharedMock.useAgentCatalog.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: { message: 'not found', status: 404 },
      refetch: vi.fn()
    });

    renderPage();

    expect(screen.queryByText('加载失败')).toBeNull();
    expect(screen.queryByText('not found')).toBeNull();
    expect(screen.getByText('登录后查看智能体')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '去登录' })).toBeNull();
    expect(screen.queryByRole('button', { name: '创建' })).toBeNull();
    expect(sharedMock.useAgentCatalog).toHaveBeenCalledWith(undefined, { enabled: false });
  });

  it('does not load skill or plugin catalogs while unsigned', () => {
    authMock.status = 'unauthenticated';
    renderPage('/market/skills');

    expect(screen.getByText('登录后查看技能')).toBeTruthy();
    expect(sharedMock.useSelfSkills).toHaveBeenCalledWith({ enabled: false });
    expect(screen.queryByText('登录后查看并组合当前租户开放的插件')).toBeNull();
    cleanup();
    renderPage('/market/plugins');
    expect(screen.getByText('登录后查看并组合当前租户开放的插件')).toBeTruthy();
  });

  it('keeps the original market create actions in other catalogs', async () => {
    renderPage('/market/agents');

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    expect(await screen.findByRole('menuitem', { name: '导入开源技能' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '新建智能体' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '新建模型' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '新建工作流' })).toBeTruthy();
  });

  it('opens workflow creation as a modal with name, description and tags', async () => {
    renderPage('/market/workflows?create=workflow');

    const dialog = await screen.findByRole('dialog', { name: '新建工作流' });
    expect(within(dialog).getByLabelText('名称')).toBeTruthy();
    expect(within(dialog).getByLabelText('描述')).toBeTruthy();
    expect(within(dialog).getByLabelText('标签')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/market/workflows?create=workflow');
  });

  it('keeps unavailable workflow creation out of the menu and rejects direct modal navigation', async () => {
    hostFeatures.unavailable = ['workflowCatalog'];
    sharedMock.useSelfWorkflows.mockClear();
    renderPage('/market/workflows?create=workflow');

    expect(screen.getByText('当前入口不可用。')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '新建工作流' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    expect(await screen.findByRole('menuitem', { name: '新建模型' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '新建工作流' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '对话创建工作流' })).toBeNull();
    expect(
      sharedMock.useSelfWorkflows.mock.calls.every(([options]) => options?.enabled === false)
    ).toBe(true);
  });

  it('edits a self-created intelligent agent in the shared marketplace editor', () => {
    renderPage();

    const card = screen
      .getAllByText('BaseAgent')
      .map((element) => element.closest('.market-agent-card'))
      .find((element): element is HTMLElement => element instanceof HTMLElement);
    if (!card) throw new Error('BaseAgent card not found');
    const actions = card.querySelector('.catalog-item__actions');
    expect(actions).toBeTruthy();
    expect(
      [...(actions?.querySelectorAll('button') ?? [])].map((button) => button.textContent)
    ).toEqual(['编辑']);
    fireEvent.click(within(card).getByRole('button', { name: '编辑' }));

    expect(screen.getByTestId('location').textContent).toBe('/market/agent?id=authoring-agent-1');
  });

  it('imports skills directly from the catalog toolbar', async () => {
    renderPage('/market/skills');
    fireEvent.click(screen.getByRole('button', { name: '导入开源技能' }));
    expect(await screen.findByLabelText('导入开源技能抽屉')).toBeTruthy();
  });

  it('does not allow skill import without permission', () => {
    authMock.roles = ['member'];
    renderPage('/market/skills');
    expect(
      (screen.getByRole('button', { name: '导入开源技能' }) as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '导入开源技能' }));
    expect(screen.queryByLabelText('导入开源技能抽屉')).toBeNull();
  });

  it('keeps model creation available when no skill import permission exists', () => {
    authMock.permissions = [];
    authMock.roles = ['member'];
    renderPage('/market/models?tab=browse');
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    expect(screen.queryByRole('menuitem', { name: '导入开源技能' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '新建模型' })).toBeTruthy();
  });

  it('opens the selected agent detail when the row is clicked', () => {
    renderPage();

    const card = screen
      .getAllByText('Custom Worker')
      .map((element) => element.closest('.market-agent-card'))
      .find((element): element is HTMLElement => element instanceof HTMLElement);
    if (!card) throw new Error('Custom Worker card not found');
    fireEvent.click(card);

    expect(screen.getByTestId('location').textContent).toBe('/market/agents/detail?id=ta-custom');
    expect(launchMutate).not.toHaveBeenCalled();
  });

  it('shows only agent actions on the catalog card', () => {
    renderPage();
    const card = screen
      .getAllByText('Custom Worker')
      .map((element) => element.closest('.market-agent-card'))
      .find((element): element is HTMLElement => element instanceof HTMLElement);
    if (!card) throw new Error('Custom Worker card not found');
    expect(within(card).queryByRole('button', { name: /收藏/ })).toBeNull();
    expect(within(card).queryByRole('button', { name: '立即体验' })).toBeNull();
    expect(card.getAttribute('role')).toBe('link');
    expect(card.getAttribute('aria-label')).toBe('Custom Worker，查看详情');
  });
  it('renders real usage counts on agent cards', () => {
    renderPage();

    expect(screen.getAllByText('使用 12 次').length).toBeGreaterThan(0);
  });

  it('opens a platform-native agent detail before launching a session', () => {
    renderPage();

    const card = screen
      .getAllByText('BaseAgent')
      .map((element) => element.closest('.market-agent-card'))
      .find((element): element is HTMLElement => element instanceof HTMLElement);
    if (!card) throw new Error('BaseAgent card not found');
    fireEvent.click(card);

    expect(screen.getByTestId('location').textContent).toBe(
      '/market/agents/detail?id=8739e4ffd940'
    );
    expect(launchMutate).not.toHaveBeenCalled();
  });

  it('filters skills by their visible labels without duplicate detail buttons', () => {
    sharedMock.useSelfSkills.mockReturnValue({
      data: [
        skillView({
          id: 'skill-summary',
          name: '周报摘要技能',
          key: 'ops.weekly-summary',
          operations: ['summarize'],
          i18n: { defaultLocale: 'zh-CN', translations: { 'zh-CN': { 'tags.0': '写作' } } }
        }),
        skillView({
          id: 'skill-translate',
          name: '多语翻译技能',
          key: 'ops.translate',
          operations: ['translate']
        })
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const { container } = renderPage('/market/skills');

    const filter = screen.getByLabelText('技能标签');
    expect(within(filter).getByRole('option', { name: '写作' })).toBeTruthy();
    const summaryCard = screen.getByText('周报摘要技能').closest('.market-product-card');
    expect(summaryCard?.querySelector('.market-product-actions')).toBeNull();
    expect(summaryCard?.getAttribute('role')).toBe('link');
    expect(summaryCard?.querySelector('.market-product-footer button')).toBeNull();

    fireEvent.click(within(filter).getByRole('option', { name: '写作' }));

    expect(container.querySelectorAll('.skills-hub-card')).toHaveLength(1);
    expect(screen.getByText('周报摘要技能')).toBeTruthy();
    expect(screen.queryByText('多语翻译技能')).toBeNull();

    fireEvent.click(within(filter).getByRole('option', { name: '全部' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索技能' }), {
      target: { value: '多语' }
    });
    expect(screen.getByText('多语翻译技能')).toBeTruthy();
    expect(screen.queryByText('周报摘要技能')).toBeNull();
  });

  it('filters workflows by authored categories and keeps node types out of category tags', () => {
    sharedMock.useSelfWorkflows.mockReturnValue({
      data: [
        workflowView({
          id: 'workflow-model',
          tags: ['写作'],
          name: '内容生成工作流',
          graph: {
            nodeCount: 4,
            kinds: [
              { kind: 'Start', count: 1 },
              { kind: 'ModelCall', count: 2 },
              { kind: 'End', count: 1 }
            ]
          }
        }),
        workflowView({
          id: 'workflow-approval',
          tags: ['审批'],
          name: '人工审批工作流',
          graph: {
            nodeCount: 3,
            kinds: [
              { kind: 'Start', count: 1 },
              { kind: 'HumanApproval', count: 1 },
              { kind: 'End', count: 1 }
            ]
          }
        })
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const { container } = renderPage('/market/workflows');

    const filter = screen.getByLabelText('工作流标签');
    expect(within(filter).queryByRole('option', { name: '大模型调用' })).toBeNull();
    expect(within(filter).getByRole('option', { name: '写作' })).toBeTruthy();
    expect(container.querySelector('.catalog-item__tag-count')).toBeNull();
    const workflowCard = screen.getByText('内容生成工作流').closest('.market-plugin-card');
    expect(workflowCard?.querySelector('.market-plugin-actions')).toBeNull();

    fireEvent.click(within(filter).getByRole('option', { name: '审批' }));

    expect(container.querySelectorAll('.market-plugin-card')).toHaveLength(1);
    expect(screen.getByText('人工审批工作流')).toBeTruthy();
    expect(screen.queryByText('内容生成工作流')).toBeNull();

    fireEvent.click(within(filter).getByRole('option', { name: '全部' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索工作流' }), {
      target: { value: '大模型调用' }
    });
    expect(screen.getByText('内容生成工作流')).toBeTruthy();
    expect(screen.queryByText('人工审批工作流')).toBeNull();
  });
});

function renderPage(path = '/market/agents', navigationProvided = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          {navigationProvided ? (
            <DesktopWindowProvider
              value={{
                embedded: false,
                navigationProvided: true,
                setCloseWarning: () => {},
                preservesDestination: () => true
              }}
            >
              <MarketPage />
            </DesktopWindowProvider>
          ) : (
            <MarketPage />
          )}
          <LocationProbe />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{location.pathname + location.search}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function launchContext(overrides: Partial<AgentLaunchContext> = {}): AgentLaunchContext {
  return {
    targetKind: 'installation',
    installationId: 'ta-tlclaw',
    agentId: 'agtTlClaw001',
    environmentId: 'env-1',
    deploymentRevisionId: 'dr-1',
    deploymentRevisionDigest: 'dr-digest',
    runtimeRevisionId: 'rr-1',
    runtimeRevisionDigest: 'rr-digest',
    executionMode: 'sandbox',
    runtimeSessionId: 'session-1',
    conversationId: 'conv-1',
    triggerId: 'trigger-1',
    triggerKind: 'manual',
    ...overrides
  };
}

function agentView(overrides: Partial<AgentCatalogView>): AgentCatalogView {
  return {
    id: 'ta-agent',
    tenantAgentId: 'ta-agent',
    agentDefinitionId: 'agt-agent',
    agentReleaseId: 'rel-agent',
    key: 'agent',
    name: 'Agent',
    subtitle: 'Subtitle',
    description: 'Description',
    plugin: 'office',
    department: 'platform',
    source: 'official',
    publisher: 'Platform',
    icon: 'bot',
    accent: '#1677ff',
    rating: 0,
    tags: ['办公'],
    listTags: [],
    usageCount: 12,
    launchMode: 'internal_route',
    launchRoute: '/agent-runtime',
    launchQuery: {},
    status: 'enabled',
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function skillView(overrides: Partial<TenantSkillView> = {}): TenantSkillView {
  return {
    id: 'skill-1',
    tenantId: 'tenant-1',
    name: '技能',
    description: '可复用技能',
    status: 'active',
    latestRevisionNumber: 1,
    latestRevisionStatus: 'ready',
    latestRevisionRevoked: false,
    operations: [],
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-08-10T08:00:00Z',
    ...overrides
  };
}

function workflowView(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: 'workflow-1',
    name: '工作流',
    description: '自动完成任务',
    version: 1,
    releaseStatus: 'stable',
    graph: { nodeCount: 0, kinds: [] },
    updatedAt: '2026-08-10T08:00:00Z',
    ...overrides
  };
}
