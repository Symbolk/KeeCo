import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiGet } from '@keeco/shared/api';
import { apiGet as pluginApiGet, apiCommand as pluginApiCommand } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
const id = (n: number) => '01900000-0000-7000-8000-' + String(n).padStart(12, '0');
import CapabilitiesPage from './CapabilitiesPage';
const auth = vi.hoisted(() => ({
  user: { kind: 'local-owner', ownerId: 'owner-one', accountId: '' },
  status: 'authenticated'
}));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
vi.mock('@keeco/shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api/client')>()),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => auth }));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: () => ({
    data: { agents: [] },
    loading: false,
    settled: true,
    refresh: async () => {}
  })
}));
vi.mock('@keeco/shared/hooks', () => ({ useSelfModels: () => ({ data: [] }) }));
vi.mock('@keeco/components/advanced/ProPageContainer', () => ({
  ProPageContainer: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  )
}));
function Path() {
  const location = useLocation();
  return (
    <>
      <output aria-label="location">{location.pathname + location.search}</output>
      <output aria-label="navigation-state">{JSON.stringify(location.state)}</output>
    </>
  );
}
function mount(path = '/market') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const tree = (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/market/*" element={<CapabilitiesPage />} />
            <Route path="/settings/capabilities/*" element={<CapabilitiesPage />} />
            <Route path="/session" element={null} />
          </Routes>
          <Path />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
  return { ...render(tree), client, tree };
}
beforeEach(() => {
  auth.user.ownerId = 'owner-one';
  auth.status = 'authenticated';
  vi.mocked(apiGet).mockResolvedValue({ capabilities: [], executors: [], records: [] });
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (
      path === '/api/v1/plugin-resources/items' ||
      path === '/api/v1/plugin-resources/installations'
    )
      return [] as never;
    if (path === '/api/v1/standard-plugins/packages') return { packages: [] } as never;
    if (path === '/api/v1/standard-plugins/installations') return [] as never;
    if (path === '/api/v1/standard-plugins/capabilities')
      return { import: true, catalog: true } as never;
    throw new Error(`Unexpected plugin request: ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('shows the shipped Lingji release above built-ins and omits uncategorized packages from discovery', async () => {
  const pkg = { packageId: id(31), digest: 'digest', originalVersion: '1.0', components: [] };
  const packages = [
    {
      ...pkg,
      packageKey: 'external-klein',
      name: '灵玑•Klein',
      publisher: 'KeeCo',
      tags: ['官方', 'Lingji', '工具']
    },
    { ...pkg, packageKey: '@keeco/bundle-klein', digest: 'other-content', name: '灵玑•Klein' },
    { ...pkg, packageKey: '@keeco/bundle-klein', hostKey: 'klein' },
    { ...pkg, packageKey: '@keeco/bundle-whiteboard', hostKey: 'whiteboard', name: '白板' },
    { ...pkg, packageKey: '@keeco/bundle-appweave', hostKey: 'appweave' }
  ];
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path === '/api/v1/plugin-resources/items') return [] as never;
    if (path.endsWith('/packages')) return { packages } as never;
    if (path.endsWith('/installations'))
      return [
        {
          installation: { id: id(35), observedState: 'installed_disabled' },
          revision: packages[2]
        },
        {
          installation: { id: id(36), observedState: 'releasing' },
          revision: { ...packages[4], digest: 'prior-release' },
          managedRevisionDigest: 'digest'
        }
      ] as never;
    return { import: false, catalog: true } as never;
  });
  mount('/market/plugins');
  const library = await screen.findByLabelText('插件库');
  expect(
    within(library)
      .getAllByRole('heading')
      .map((h) => h.textContent)
  ).toEqual(['灵玑专区', 'KeeCo 内置']);
  const [showcase, builtins] = library.querySelectorAll('section');
  expect([...showcase!.querySelectorAll('strong')].map((item) => item.textContent)).toEqual([
    'LinKeeMem',
    '织语',
    'Klein'
  ]);
  expect(within(builtins!).getAllByRole('link')).toHaveLength(1);
  expect(within(library).queryByText('灵玑•Klein')).toBeNull();
  expect(within(showcase!).getByText('已停用')).toBeTruthy();
  expect(within(showcase!).getByText('释放中')).toBeTruthy();
  expect(within(library).queryByText('已安装其他版本')).toBeNull();
  const klein = within(showcase!).getByRole('link', { name: /Klein.*灵玑.*官方/ });
  fireEvent.click(klein);
  const header = (await screen.findByRole('heading', { name: 'Klein' })).closest('header')!;
  expect(
    within(header)
      .getAllByText(/^(灵玑|官方)$/)
      .map((tag) => tag.textContent)
  ).toEqual(['灵玑', '官方']);
  fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
  fireEvent.click(await screen.findByRole('link', { name: /已安装 · 2/ }));
  expect(screen.queryByText('LinKeeMem')).toBeNull();
});
it('finds Plane by its generator tag and shows both provenance labels in the library and detail', async () => {
  const pkg = {
    packageId: id(32),
    packageKey: 'plane',
    originalVersion: '0.1.0',
    digest: 'digest',
    name: 'Plane',
    generatedBy: 'Klein',
    tags: ['灵玑', 'Klein'],
    components: []
  };
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [pkg] } as never;
    if (path.endsWith('/installations')) return [] as never;
    return { import: true, catalog: true } as never;
  });
  mount('/market/plugins?search=Klein');
  const row = await screen.findByRole('link', { name: /Plane/ });
  expect(within(row).getByText('灵玑')).toBeTruthy();
  expect(within(row).getByText('Klein')).toBeTruthy();
  expect(within(row).queryByText('官方')).toBeNull();
  fireEvent.click(row);
  expect(await screen.findByRole('heading', { name: 'Plane' })).toBeTruthy();
  expect(screen.getByText('灵玑 · Klein')).toBeTruthy();
});
it('shows protocol support without catalog requests or installation controls', () => {
  mount('/market/protocols');
  const page = screen.getByRole('region', { name: '协议' });
  expect(
    within(page)
      .getAllByRole('heading', { level: 2 })
      .map((node) => node.textContent)
  ).toEqual(['MCP', 'ACP', 'A2A', 'A2UI']);
  expect(within(page).getAllByText('已支持')).toHaveLength(4);
  expect(within(page).queryByRole('button')).toBeNull();
});
it('keeps a failed current plugin installation retryable without granting code trust', async () => {
  const pkg = {
    packageId: id(30),
    packageKey: '@example/current',
    originalVersion: '1.0.0',
    digest: `sha256:${'a'.repeat(64)}`,
    components: [{ id: 'host', name: 'Current plugin', kind: 'bundle-host' }]
  };
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [pkg] } as never;
    if (path.endsWith('/installations')) return [] as never;
    return { import: true, catalog: true } as never;
  });
  vi.mocked(pluginApiCommand).mockRejectedValue(new Error('Isolated install failure'));
  mount(`/market/plugins?plugin=${encodeURIComponent(pkg.packageKey)}`);
  const install = await screen.findByRole('button', { name: '安装插件' });
  fireEvent.click(install);
  await screen.findByRole('alert');
  expect(pluginApiCommand).toHaveBeenCalledWith(
    '/api/v1/standard-plugins/installations',
    expect.objectContaining({ packageId: pkg.packageId, scopeKind: 'user' })
  );
  expect((install as HTMLButtonElement).disabled).toBe(false);
  expect(pluginApiCommand).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '信任此版本' })).toBeNull();
  fireEvent.click(install);
  await waitFor(() => expect(pluginApiCommand).toHaveBeenCalledTimes(2));
  expect(
    vi
      .mocked(pluginApiCommand)
      .mock.calls.every(([path]) => path === '/api/v1/standard-plugins/installations')
  ).toBe(true);
});

it('keeps an existing installed-catalog bookmark usable across both views', async () => {
  mount('/market/mcp?section=installed&search=文档');
  const installed = await screen.findByRole('link', { name: /已安装/ });
  expect(installed.getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('link', { name: '发现 MCP' }));
  expect(installed.getAttribute('aria-current')).toBeNull();
  expect(screen.getByLabelText('location').textContent).toContain('search=');
});

it('keeps a filtered plugin catalog when moving between details and settings, without running a prompt', async () => {
  const pkg = {
    packageId: id(31),
    packageKey: '@keeco/bundle-whiteboard',
    hostKey: 'whiteboard',
    name: '白板',
    summary: '整理图形',
    publisher: 'KeeCo',
    digest: 'sha256:test',
    originalVersion: '1.0',
    features: [{ key: 'whiteboard', name: '白板', summary: '整理图形' }],
    components: []
  };
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [pkg] } as never;
    if (path.endsWith('/installations'))
      return [
        {
          revision: pkg,
          installation: { id: id(32), packageId: pkg.packageId, observedState: 'active' },
          control: { phase: 'idle', acquisitions: [] }
        }
      ] as never;
    throw new ApiError(403, 'Forbidden');
  });
  mount('/market/plugins?view=installed&q=白板');
  fireEvent.click((await screen.findByText('整理图形')).closest('a')!);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  expect(await screen.findByRole('switch', { name: '启用插件' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toContain(
    '/settings/capabilities/plugins?'
  );
  fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
  await screen.findByRole('button', { name: '立即试用' });
  fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
  expect(
    ((await screen.findByRole('textbox', { name: '搜索插件' })) as HTMLInputElement).value
  ).toBe('白板');
  expect(screen.getByText('整理图形').closest('a')!).toBe(document.activeElement);
  expect(pluginApiCommand).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('整理图形').closest('a')!);
  fireEvent.click(await screen.findByRole('button', { name: '立即试用' }));
  expect(screen.getByLabelText('location').textContent).toBe('/session');
  expect(screen.getByLabelText('navigation-state').textContent).toContain('launchPrompt');
  expect(pluginApiCommand).not.toHaveBeenCalled();
});

it.each(['/market', '/market/applications', '/settings/capabilities/applications'])(
  'opens the plugin library from %s',
  async (path) => {
    mount(path);
    const management = path.startsWith('/settings');
    await screen.findByRole('heading', { name: management ? '已安装插件' : '插件目录' });
    expect(screen.getByLabelText('location').textContent).toBe(
      management ? '/settings/capabilities/plugins' : '/market/plugins'
    );
    expect(screen.queryByRole('link', { name: '应用' })).toBeNull();
  }
);
it.each([
  ['agents', 'agent-adapter'],
  ['skills', 'agent-skill'],
  ['mcp', 'mcp-server']
])('lists the supplying plugin under %s', async (category, kind) => {
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages'))
      return {
        packages: ['agent-adapter', 'agent-skill', 'mcp-server'].map((value) => ({
          packageId: value,
          packageKey: value,
          digest: 'sha256:' + value,
          components: [{ id: value, name: value, kind: value }]
        }))
      } as never;
    if (path.endsWith('/installations') || path.endsWith('/frameworks')) return [] as never;
    return { import: true, catalog: true } as never;
  });
  mount('/market/' + category);
  const row = await screen.findByRole('link', { name: new RegExp(kind) });
  expect(row.getAttribute('href')).toContain('plugin=' + kind);
  expect(
    screen.queryByRole('link', {
      name: new RegExp(kind === 'agent-skill' ? 'mcp-server' : 'agent-skill')
    })
  ).toBeNull();
  expect(screen.queryByText('灵玑专区')).toBeNull();
  expect(within(row).getByText('未安装')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '安装状态' })).toBeTruthy();
  fireEvent.click(row);
  const back = await screen.findByRole('button', { name: /返回(?:智能体|技能| MCP )目录/ });
  fireEvent.click(back);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('href')).toBe(row.getAttribute('href'))
  );
  expect(pluginApiCommand).not.toHaveBeenCalled();
});

it('opens the community source and keeps remote keywords separate from verified labels', async () => {
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [] } as never;
    if (path.endsWith('/installations')) return [] as never;
    if (path.endsWith('/community'))
      return {
        configured: true,
        plugins: [
          {
            id: id(42),
            name: '社区项目',
            summary: '跨团队协作',
            version: '1.0',
            tags: ['官方', '协作'],
            detailUrl: 'https://example.org/hub/plugins/detail?id=' + id(42)
          }
        ]
      } as never;
    return { import: false, catalog: true } as never;
  });
  mount('/market/plugins');
  fireEvent.click(await screen.findByRole('link', { name: '灵玑社区' }));
  const remote = await screen.findByRole('link', { name: /社区项目/ });
  expect(remote.getAttribute('href')).toContain(id(42));
  expect(within(remote).getByText('协作')).toBeTruthy();
  expect(within(remote).queryByText('官方')).toBeNull();
  expect(screen.queryByLabelText('插件库')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索插件' }), {
    target: { value: '不存在' }
  });
  await screen.findByText('没有匹配的插件');
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  await screen.findByRole('link', { name: /社区项目/ });
});

it('renders supplied resources in order and ends the detail with About', async () => {
  const pkg = {
    packageId: id(39),
    packageKey: 'resources',
    digest: 'release',
    components: [
      { id: 'a', kind: 'agent', name: 'Agent A' },
      { id: 's', kind: 'skill', name: 'Skill S' },
      { id: 'm', kind: 'mcp-server', name: 'MCP M' },
      { id: 'w', kind: 'workflow', name: 'Workflow W' }
    ]
  };
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [pkg] } as never;
    if (path.endsWith('/installations')) return [] as never;
    return { import: false, catalog: true } as never;
  });
  mount('/market/plugins?plugin=resources');
  const detail = await screen.findByLabelText('插件详情正文');
  const headings = within(detail)
    .getAllByRole('heading', { level: 2 })
    .map((el) => el.textContent);
  expect(headings).toEqual(['连接', '授权', '智能体', '技能', 'MCP 服务', '工作流', '关于']);
  expect(within(detail).queryByText('模板库')).toBeNull();
  expect(pluginApiCommand).not.toHaveBeenCalled();
});

it.each(['agent', 'skill'] as const)(
  'opens an installed published %s alongside standard plugins and passes only the original pinned grant to Session',
  async (kind) => {
    const title = kind === 'agent' ? '内部审阅智能体' : '内部审阅技能';
    const item = { id: id(701), kind, name: title, summary: '审阅报告', publisherName: '研发' };
    const version = {
      id: id(702),
      label: '2.0',
      artifactDigest: 'sha256:' + 'a'.repeat(64),
      manifest: { schemaVersion: 1, capabilities: [], permissions: [], hosts: ['personal-local'] }
    };
    const resource = { item, version, installAvailable: true };
    const installation = {
      id: id(703),
      itemId: item.id,
      desiredState: 'enabled',
      realizationState: 'ready',
      controlRevision: 5,
      effectiveRevisionId: id(704),
      admissionOpen: true,
      operationId: id(705),
      versionPolicy: 'fixed'
    };
    const selection =
      kind === 'agent'
        ? {
            agentId: id(710),
            agentInstallationId: installation.id,
            agentInstallationRevisionId: installation.effectiveRevisionId,
            skills: []
          }
        : {
            skills: [
              {
                skillId: id(711),
                revisionId: id(712),
                storeInstallationId: installation.id,
                storeInstallationRevisionId: installation.effectiveRevisionId
              }
            ]
          };
    vi.mocked(pluginApiGet).mockImplementation(async (path, options) => {
      if (path === '/api/v1/standard-plugins/packages') return { packages: [] } as never;
      if (path === '/api/v1/standard-plugins/installations') return [] as never;
      if (path === '/api/v1/standard-plugins/capabilities')
        return { catalog: true, import: true } as never;
      if (path === '/api/v1/plugin-resources/items')
        return (options?.query?.kind === kind ? [resource] : []) as never;
      if (path === '/api/v1/plugin-resources/installations')
        return (options?.query?.kind === kind ? [installation] : []) as never;
      if (path === '/api/v1/plugin-resources/installations/' + installation.id)
        return {
          installation,
          operation: { phase: 'succeeded' },
          effective: {
            revision: { id: installation.effectiveRevisionId },
            version: { id: version.id, label: version.label },
            plan: { graph: [], versionId: version.id }
          },
          resource,
          actions: { useInSessionAvailable: true }
        } as never;
      throw new Error('Unexpected path ' + path);
    });
    vi.mocked(pluginApiCommand).mockResolvedValue(selection as never);
    const category = kind === 'agent' ? 'agents' : 'skills';
    mount(`/market/${category}?status=active&q=${encodeURIComponent(title)}`);
    const card = await screen.findByRole('link', {
      name: new RegExp(title + '已启用|' + title + ' 已启用')
    });
    fireEvent.click(card);
    await screen.findByRole('button', { name: '管理' });
    expect(screen.queryByRole('button', { name: '停用' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '管理' }));
    await screen.findByRole('button', { name: '停用' });
    expect(screen.getByLabelText('location').textContent).toContain(
      '/settings/capabilities/' + category
    );

    await screen.findByRole('heading', { name: title });
    fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
    await waitFor(() => expect(screen.getByLabelText('location').textContent).toBe('/session'));
    const state = JSON.parse(screen.getByLabelText('navigation-state').textContent!);
    expect(state).toEqual(
      kind === 'agent'
        ? {
            mentionAgent: {
              id: id(710),
              name: title,
              installationId: id(703),
              installationRevisionId: id(704)
            }
          }
        : { launchSkills: [{ ...selection.skills[0], name: title }] }
    );
    expect(pluginApiCommand).toHaveBeenCalledWith(
      '/api/v1/plugin-resources/installations/' + installation.id + '/session-selection',
      kind === 'agent' ? { allowAgent: true } : { maxSkills: 8 },
      { inheritTenantScope: false }
    );
  }
);
