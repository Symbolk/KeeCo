import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiGet } from '@keeco/shared/api';
import { apiGet as pluginApiGet, apiCommand as pluginApiCommand } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import giteeLogo from '@keeco/shared/assets/logos/communications/gitee.svg';
import tencentMeetingLogo from '@keeco/shared/assets/logos/communications/tencent-meeting.png';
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
    if (path.endsWith('/client-installations'))
      return { installations: { cursor: true, 'kimi-work': true, 'gemini-cli': false } } as never;
    if (path.endsWith('/mcp-registry'))
      return { entries: [], local: { listeners: [], calls: [], scanFailed: false } } as never;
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
it('groups plugins by origin and keeps service logos and retired entries consistent with installed shortcuts', async () => {
  const pkg = { packageId: id(31), digest: 'digest', originalVersion: '1.0', components: [] };
  const packages = [
    {
      ...pkg,
      packageKey: 'external-klein',
      name: '灵玑•Klein',
      publisher: 'KeeCo',
      tags: ['官方', 'Lingji', '灵玑专区', 'Klein app plugins', '工具']
    },
    { ...pkg, packageKey: '@keeco/bundle-klein', digest: 'other-content', name: '灵玑•Klein' },
    { ...pkg, packageKey: '@keeco/bundle-klein', hostKey: 'klein' },
    { ...pkg, packageKey: '@keeco/bundle-whiteboard', hostKey: 'whiteboard', name: '白板' },
    { ...pkg, packageKey: '@keeco/bundle-appweave', hostKey: 'appweave' },
    { ...pkg, packageKey: 'plane', generatedBy: 'Klein', name: 'Plane' },
    ...[
      ['github', 'GitHub'],
      ['gitee', 'Gitee'],
      ['tencent-meeting', '腾讯会议'],
      ['feishu', '飞书'],
      ['http-request', 'HTTP 请求']
    ].map(([hostKey, name]) => ({
      ...pkg,
      packageKey: '@keeco/bundle-' + hostKey,
      hostKey,
      name
    })),
    {
      ...pkg,
      packageKey: '@keeco/bundle-lingji-community',
      hostKey: 'lingji-community',
      name: '灵玑社区'
    }
  ];
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path === '/api/v1/plugin-resources/items') return [] as never;
    if (path.endsWith('/packages'))
      return {
        packages,
        builtins: [
          {
            key: 'memory',
            packageKey: 'linkeemem',
            name: 'LinKeeMem',
            digest: 'memory-supply',
            version: '0.1.0',
            components: [
              { id: 'skill:linkeemem', name: 'linkeemem', kind: 'agent-skill' },
              { id: 'mcp:linkeemem', name: 'linkeemem', kind: 'mcp-server' }
            ]
          }
        ]
      } as never;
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
        },
        ...packages.slice(6, -1).map((revision, index) => ({
          installation: { id: id(40 + index), observedState: 'active' },
          revision
        }))
      ] as never;
    return { import: false, catalog: true } as never;
  });
  mount('/market/plugins');
  const library = await screen.findByLabelText('插件库');
  expect(
    within(library)
      .getAllByRole('heading')
      .map((h) => h.textContent)
  ).toEqual(['灵玑专区', 'KeeCo内置', '应用插件', 'Klein应用插件']);
  const [showcase, builtins, apps, generated] = library.querySelectorAll('section');
  expect([...showcase!.querySelectorAll('strong')].map((item) => item.textContent)).toEqual([
    '灵玑社区',
    'LinKeeMem',
    '织语',
    'Klein'
  ]);
  const memoryPlugin = within(showcase!).getByRole('link', { name: /LinKeeMem/ });
  expect(memoryPlugin.getAttribute('href')).toBe('/market/plugins?plugin=linkeemem');
  expect(within(builtins!).getAllByRole('link')).toHaveLength(1);
  const imported = within(apps!).getByRole('link', { name: /灵玑•Klein/ });
  expect(within(imported).getByText('应用插件')).toBeTruthy();
  expect(within(imported).queryByText('灵玑专区')).toBeNull();
  expect(within(imported).queryByText('Klein app plugins')).toBeNull();
  expect(within(imported).queryByText('工具')).toBeNull();
  expect(within(generated!).getByRole('link', { name: /Plane/ })).toBeTruthy();
  const shortcuts = screen.getByRole('navigation', { name: '已安装插件' });
  for (const [name, logo] of [
    ['GitHub', null],
    ['Gitee', giteeLogo],
    ['腾讯会议', tencentMeetingLogo]
  ] as const) {
    const card = within(apps!).getByRole('link', { name: new RegExp(name) });
    const shortcut = within(shortcuts).getByRole('link', { name });
    for (const link of [card, shortcut]) {
      if (logo) expect(link.querySelector('img')?.getAttribute('src')).toBe(logo);
      else expect(link.querySelector('svg[data-icon="github"]')).toBeTruthy();
    }
  }
  expect(screen.queryByText('HTTP 请求')).toBeNull();
  expect(within(showcase!).getByText('已停用')).toBeTruthy();
  expect(within(showcase!).getByText('释放中')).toBeTruthy();
  expect(within(library).queryByText('已安装其他版本')).toBeNull();
  fireEvent.click(memoryPlugin);
  expect(await screen.findByRole('heading', { name: 'LinKeeMem' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '技能' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'MCP 服务' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'MCP 注册中心' }).getAttribute('href')).toBe(
    '/market/mcp?q=linkeemem'
  );
  fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
  fireEvent.click(await screen.findByRole('link', { name: /Klein.*灵玑专区/ }));
  const header = (await screen.findByRole('heading', { name: 'Klein' })).closest('header')!;
  expect(within(header).getByText('灵玑专区')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
  fireEvent.click(await screen.findByRole('link', { name: /已安装 · 6/ }));
  expect(screen.queryByText('LinKeeMem')).toBeNull();
  expect(screen.queryByText('HTTP 请求')).toBeNull();
});
it.each([
  '/market/plugins?plugin=linkeemem',
  '/market/plugins?plugin=linkeemem&panel=config',
  '/settings/capabilities/plugins?plugin=linkeemem'
])('retries the memory engine and retains MCP sharing from %s', async (path) => {
  const pkg = {
    packageKey: 'linkeemem',
    name: 'LinKeeMem',
    builtin: 'memory',
    digest: 'core-digest',
    originalVersion: '0.1.0',
    packageId: id(28),
    components: []
  };
  let running = false;
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages'))
      return {
        packages: [pkg],
        builtins: [{ ...pkg, key: 'memory', version: pkg.originalVersion }]
      } as never;
    if (path === '/api/v1/standard-plugins/installations')
      return [
        { revision: pkg, installation: { id: id(29), observedState: 'installed_disabled' } }
      ] as never;
    if (path.endsWith('/memory/server'))
      return (
        running
          ? { state: 'running', origin: 'http://127.0.0.1:12345' }
          : { state: 'failed', reason: 'listener' }
      ) as never;
    if (path.startsWith('/api/v1/plugin-resources/')) return [] as never;
    return { import: false, catalog: true } as never;
  });
  vi.mocked(pluginApiCommand).mockImplementation(async (path) => {
    expect(path).toBe('/api/v1/standard-plugins/builtins/memory/install');
    running = true;
    return {} as never;
  });
  mount(path);
  expect(await screen.findByRole('heading', { name: '对外服务启动失败' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试启动' }));
  expect(await screen.findByRole('heading', { name: '记忆服务已启动' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '在 MCP 注册中心管理共享' }).getAttribute('href')).toBe(
    '/market/mcp?q=linkeemem&manage=keeco.memory'
  );
  expect(screen.getByRole('link', { name: '打开记忆' }).getAttribute('href')).toBe(
    '/memory/personal'
  );
  expect(
    vi
      .mocked(pluginApiGet)
      .mock.calls.some(([path]) => path.startsWith('/api/v1/plugin-mcp/installations/'))
  ).toBe(false);
});
it.each([false, true])(
  'resolves a saved HTTP plugin link only for an existing installation (%s)',
  async (installed) => {
    const pkg = {
      packageId: id(60),
      packageKey: '@keeco/bundle-http-request',
      digest: 'old',
      name: 'HTTP 请求',
      originalVersion: '1.0',
      components: []
    };
    vi.mocked(pluginApiGet).mockImplementation(async (path) => {
      if (path.endsWith('/packages')) return { packages: [pkg] } as never;
      if (path === '/api/v1/standard-plugins/installations')
        return (
          installed
            ? [{ revision: pkg, installation: { id: id(61), observedState: 'installed_disabled' } }]
            : []
        ) as never;
      if (path.startsWith('/api/v1/plugin-resources/')) return [] as never;
      return { import: false, catalog: true } as never;
    });
    mount('/market/plugins?plugin=' + encodeURIComponent(pkg.packageKey));
    if (installed) expect(await screen.findByRole('button', { name: '管理' })).toBeTruthy();
    else expect(await screen.findByText('找不到此资源')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '安装插件' })).toBeNull();
  }
);

it('finds generated plugins by category and shows the same classification in detail', async () => {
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
  mount('/market/plugins?group=klein-app&search=Klein');
  const row = await screen.findByRole('link', { name: /Plane/ });
  expect(within(row).getByText('Klein应用插件')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '灵玑专区' })).toBeNull();
  fireEvent.click(row);
  expect(await screen.findByRole('heading', { name: 'Plane' })).toBeTruthy();
  expect(
    within(screen.getByRole('heading', { name: 'Plane' }).closest('header')!).getByText(
      'Klein应用插件'
    )
  ).toBeTruthy();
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
  const nav = within(await screen.findByRole('navigation', { name: '目录视图' }));
  expect(nav.queryByRole('link', { name: /已安装|灵玑社区/ })).toBeNull();
  fireEvent.click(nav.getByRole('link', { name: '发现 MCP' }));
  expect(nav.getByRole('link', { name: '发现 MCP' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('button', { name: /授权并检测/ })).toBeNull();
  fireEvent.click(nav.getByRole('link', { name: /最近调用来源/ }));
  expect(await screen.findByText('尚无调用记录')).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toContain('search=');
});

it('runs a separate consented detection per card and retains results across searches and retries', async () => {
  mount('/market/mcp?view=discover');
  const cursor = within(await screen.findByRole('region', { name: 'Cursor' }));
  expect(screen.queryByRole('region', { name: 'Gemini CLI' })).toBeNull();
  expect(screen.queryByText('Kimi Work')).toBeNull();
  expect(screen.getByText('已安装 1 个')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /授权并检测/ })).toHaveLength(1);
  expect(pluginApiCommand).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /显示其他/ }));
  expect(screen.queryByText('Kimi Work')).toBeNull();
  const gemini = within(screen.getByRole('region', { name: 'Gemini CLI' }));
  expect(screen.getAllByRole('button', { name: /授权并检测/ })).toHaveLength(8);
  expect(pluginApiCommand).not.toHaveBeenCalled();
  vi.mocked(pluginApiCommand).mockResolvedValueOnce({
    peers: [
      {
        name: 'lookup',
        framework: 'cursor',
        origin: 'https://tools.example',
        transport: 'http',
        enabled: true
      }
    ],
    found: true
  });
  fireEvent.click(cursor.getByRole('button', { name: /授权并检测/ }));
  expect(await cursor.findByText('lookup')).toBeTruthy();
  vi.mocked(pluginApiCommand).mockRejectedValueOnce(new Error('read failed'));
  fireEvent.click(gemini.getByRole('button', { name: /授权并检测/ }));
  expect(await gemini.findByRole('alert')).toBeTruthy();
  vi.mocked(pluginApiCommand).mockResolvedValueOnce({ peers: [], found: false });
  fireEvent.click(gemini.getByRole('button', { name: /重新检测/ }));
  expect(await gemini.findByText('未找到该框架的用户配置')).toBeTruthy();
  const input = screen.getByRole('textbox', { name: '搜索MCP' });
  fireEvent.change(input, { target: { value: 'Kimi Work' } });
  expect(screen.queryByText('Kimi Work')).toBeNull();
  fireEvent.change(input, { target: { value: 'lookup' } });
  expect(screen.queryByRole('region', { name: 'Gemini CLI' })).toBeNull();
  expect(screen.getByText('https://tools.example')).toBeTruthy();
  fireEvent.change(input, { target: { value: '' } });
  expect(await screen.findByText('未找到该框架的用户配置')).toBeTruthy();
  expect(vi.mocked(pluginApiCommand).mock.calls.map(([, body]) => body)).toEqual([
    { framework: 'cursor', consent: true },
    { framework: 'gemini-cli', consent: true },
    { framework: 'gemini-cli', consent: true }
  ]);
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
  expect(screen.getByLabelText('location').textContent).toContain('/market/plugins?');
  expect(screen.getByRole('navigation', { name: '能力分类' })).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: '设置分类' })).toBeNull();
  expect(screen.getByRole('link', { name: '配置' }).getAttribute('aria-current')).toBe('page');
  expect(
    new URLSearchParams(screen.getByLabelText('location').textContent!.split('?')[1]).get('panel')
  ).toBe('config');
  fireEvent.click(screen.getByRole('link', { name: '概览' }));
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
    await screen.findByRole('heading', { name: '插件目录' });
    expect(screen.getByLabelText('location').textContent).toBe(
      management ? '/market/plugins?view=installed' : '/market/plugins'
    );
    expect(screen.queryByRole('link', { name: '应用' })).toBeNull();
  }
);
it.each([
  ['agents', 'agent-adapter'],
  ['mcp', 'mcp-server']
])('lists the supplying plugin under %s', async (category, kind) => {
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/mcp-registry')) return { entries: [] } as never;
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
  mount('/market/' + category + (category === 'mcp' ? '?view=discover' : ''));
  const row = await screen.findByRole('link', { name: new RegExp('^' + kind) });
  expect(row.getAttribute('href')).toContain('plugin=' + kind);
  expect(
    screen.queryByRole('link', {
      name: /agent-skill/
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

const memberBundle = {
  packageId: id(810),
  packageKey: 'accounting',
  name: '财务套件',
  originalVersion: '1.0',
  digest: 'old',
  contents: {
    tools: [],
    skills: [
      {
        key: 'review',
        slug: 'report-review',
        name: '报表核对',
        summary: '核对金额',
        instruction: '按行复核金额。'
      }
    ]
  },
  components: [
    { id: 'skill:review', kind: 'agent-skill', name: 'review' },
    { id: 'mcp:ledger', kind: 'mcp-server', name: 'ledger', displayName: '账本查询' },
    { id: 'mcp:tax', kind: 'mcp-server', name: '税率查询' }
  ]
};
function memberCatalog() {
  const external = {
    ...memberBundle,
    packageId: id(815),
    packageKey: 'imported',
    name: 'Wrapper',
    contents: { tools: [], skills: [] },
    components: [{ id: 'skill:notes', kind: 'agent-skill', name: '整理笔记' }]
  };
  const published = (n: number, name: string) => ({
    item: { id: id(n), kind: 'skill', name, publisherName: '编辑部', summary: '' },
    version: { id: id(n + 10), label: '1.0', artifactDigest: 'market' }
  });
  vi.mocked(pluginApiGet).mockImplementation(async (path, options) => {
    if (path.endsWith('/packages'))
      return {
        packages: [
          {
            ...memberBundle,
            packageId: id(811),
            digest: 'new',
            contents: { tools: [], skills: [{ key: 'future', name: '新版技能', summary: '' }] },
            components: memberBundle.components.slice(1)
          },
          memberBundle,
          external
        ]
      } as never;
    if (path === '/api/v1/standard-plugins/installations')
      return [
        {
          installation: { id: id(812), observedState: 'partially_active' },
          revision: memberBundle,
          connectedComponentIds: options?.query?.inventory === 'mcp' ? ['mcp:ledger'] : []
        },
        {
          installation: { id: id(816), observedState: 'installed_disabled' },
          revision: external,
          skillOrigin: 'Codex · my-tools'
        }
      ] as never;
    if (path === '/api/v1/plugin-resources/items')
      return [published(820, '市场新技能'), published(821, '已装市场技能')] as never;
    if (path === '/api/v1/plugin-resources/installations')
      return [
        {
          id: id(830),
          itemId: id(821),
          realizationState: 'ready',
          admissionOpen: true,
          desiredState: 'enabled'
        }
      ] as never;
    if (path === '/api/self/v1/skill')
      return {
        data: [
          {
            id: id(850),
            name: '周报写作',
            key: 'creator.weekly',
            origin: 'unrecorded',
            createdByCurrentUser: true,
            latestRevisionNumber: 1,
            latestRevisionId: id(851),
            latestRevisionStatus: 'ready',
            latestRevisionRevoked: false,
            status: 'active'
          }
        ]
      } as never;
    if (path.endsWith('/frameworks/links')) return [] as never;
    if (path.endsWith('/approvals')) return { data: [] } as never;
    if (path.endsWith('/frameworks'))
      return [{ key: 'codex', label: 'Codex', projects: false }] as never;
    if (path.endsWith('/frameworks/origin/' + id(815)))
      return {
        origin: { framework: 'codex', scope: 'user', plugin: 'my-tools', path: '/skills/notes' }
      } as never;
    return { import: false, catalog: true } as never;
  });
}

it('shows only published skills in discovery and each pinned skill with its source under installed', async () => {
  memberCatalog();
  mount('/market/skills');
  const directory = await screen.findByLabelText('技能目录');
  await within(directory).findByText('报表核对');
  expect(await screen.findByText('周报写作')).toBeTruthy();
  expect(screen.getByRole('link', { name: '注册中心' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('link', { name: '发现技能' }));
  await within(directory).findByText('市场新技能');
  expect(within(directory).getByText('已装市场技能')).toBeTruthy();
  expect(within(directory).queryByText('报表核对')).toBeNull();
  expect(within(directory).queryByText('整理笔记')).toBeNull();
  fireEvent.click(await screen.findByRole('link', { name: '已安装 · 3' }));
  expect(within(directory).queryByText('市场新技能')).toBeNull();
  expect(within(directory).queryByText('新版技能')).toBeNull();
  expect(within(directory).getByText('来源 Codex · my-tools')).toBeTruthy();
  const card = within(directory).getByRole('link', { name: /报表核对/ });
  expect(within(card).getByText('report-review')).toBeTruthy();
  expect(within(card).queryByRole('link')).toBeNull();
  const source = within(card.closest('li')!).getByRole('link', { name: '来源 财务套件' });
  expect(source.getAttribute('href')).toBe('/market/plugins?plugin=accounting');
  const marketCard = within(directory).getByText('已装市场技能').closest('li')!;
  expect(
    within(marketCard)
      .getByRole('link', { name: /来源 技能市场/ })
      .getAttribute('href')
  ).toBe('/market/skills?plugin=resource%3A' + id(821));
  fireEvent.click(card);
  await screen.findByRole('heading', { level: 1, name: '报表核对' });
  expect(screen.getByText('按行复核金额。')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '财务套件' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回技能目录' }));
  const installed = within(screen.getByLabelText('技能目录'));
  expect(await installed.findByText('整理笔记')).toBeTruthy();
  fireEvent.click(installed.getByRole('link', { name: '来源 Codex · my-tools' }));
  expect(await screen.findByText('/skills/notes')).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toBe(
    '/market/skills?view=frameworks&origin=' + id(815)
  );
});

it('opens skill creation from the registry even without plugin import permission', async () => {
  memberCatalog();
  mount('/market/skills');
  fireEvent.click(await screen.findByRole('button', { name: '添加技能' }));
  expect(screen.queryByRole('button', { name: '导入本地技能' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '使用 KeeCo 创建' }));
  expect(screen.getByLabelText('location').textContent).toBe('/session');
  expect(JSON.parse(screen.getByLabelText('navigation-state').textContent!)).toEqual({
    launchPrompt: '/skill-creator '
  });
  expect(pluginApiCommand).not.toHaveBeenCalled();
});

it('opens the source plugin independently of the skill found by its slug', async () => {
  memberCatalog();
  mount('/market/skills?view=installed&q=report-review');
  const directory = await screen.findByLabelText('技能目录');
  expect(await within(directory).findByText('报表核对')).toBeTruthy();
  fireEvent.click(within(directory).getByRole('link', { name: '来源 财务套件' }));
  expect(await screen.findByRole('heading', { level: 1, name: '财务套件' })).toBeTruthy();
});

it('lists MCP servers individually and shows only connected components of the installed release', async () => {
  memberCatalog();
  mount('/market/mcp?view=installed');
  const directory = await screen.findByLabelText('MCP 目录');
  await within(directory).findByText('账本查询');
  expect(within(directory).getByText('税率查询')).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: '已连接 1' }));
  const card = within(directory).getByRole('link', { name: /账本查询/ });
  expect(within(card).getByText('已连接')).toBeTruthy();
  expect(within(card).getByText('ledger')).toBeTruthy();
  expect(within(directory).queryByText('税率查询')).toBeNull();
  fireEvent.click(card);
  await screen.findByRole('heading', { level: 1, name: '账本查询' });
  expect(screen.queryByText('税率查询')).toBeNull();
  expect(screen.queryByRole('heading', { name: '财务套件' })).toBeNull();
});

it('opens the community source and keeps remote keywords separate from verified labels', async () => {
  vi.mocked(pluginApiGet).mockImplementation(async (path, options) => {
    if (path.endsWith('/packages')) return { packages: [] } as never;
    if (path.endsWith('/installations')) return [] as never;
    if (path.endsWith('/lingji-community'))
      return {
        enabled: true,
        settingsUrl: 'https://ops.linkee.ac.cn/admin/publish/tokens',
        credentialStorage: true,
        authorizationRequest: null,
        authorizationNotice: null,
        account: null,
        expiresAt: null
      } as never;
    if (path.endsWith('/community') && options?.query?.q)
      return { configured: true, plugins: [] } as never;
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
  fireEvent.click(await screen.findByRole('link', { name: '灵玑 PluginHub' }));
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
  fireEvent.click(screen.getByRole('button', { name: '关联社区账号' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).queryByRole('combobox')).toBeNull();
  expect(within(drawer).queryByLabelText('一次性配对码')).toBeNull();
  const popup = { opener: null, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  const target = 'https://ops.linkee.ac.cn/admin/publish/tokens?keeco=request_fixture';
  vi.mocked(pluginApiCommand).mockResolvedValue({ url: target });
  try {
    fireEvent.click(within(drawer).getByRole('button', { name: '前往社区授权' }));
    await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(target));
    expect(pluginApiCommand).toHaveBeenCalledWith('/api/v1/lingji-community/authorize', {});
  } finally {
    open.mockRestore();
  }
});

it('renders supplied resources in order and ends the detail with About', async () => {
  const pkg = {
    packageId: id(39),
    packageKey: 'resources',
    digest: 'release',
    contents: {
      tools: [],
      skills: [
        { key: 's', name: 'Skill S', summary: '核对报表', instruction: '逐项核对本期报表。' }
      ]
    },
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
  fireEvent.click(within(detail).getByRole('button', { name: /Skill S/ }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('逐项核对本期报表。');
  fireEvent.click(within(dialog).getByRole('button', { name: /close|关闭/i }));
  fireEvent.click(within(detail).getByRole('button', { name: 'Agent A' }));
  expect(await within(await screen.findByRole('dialog')).findByText('组件标识')).toBeTruthy();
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
    expect(screen.getByLabelText('location').textContent).toContain('/market/' + category);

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

it('separates hosted memory from an independently deployed endpoint and opens client configuration', async () => {
  vi.mocked(pluginApiGet).mockImplementation(async (path) => {
    if (path.endsWith('/packages')) return { packages: [] } as never;
    if (path.endsWith('/installations')) return [] as never;
    if (path.endsWith('/mcp-registrations')) return { stdioPrograms: [] } as never;
    if (path.endsWith('/mcp-registry'))
      return {
        entries: [
          {
            kind: 'embedded',
            role: 'server-and-client',
            name: 'LinKeeMem',
            serviceKey: 'keeco.memory',
            tools: ['memory.read', 'memory.write'],
            managementPath: '/market/plugins?plugin=linkeemem'
          },
          {
            kind: 'connection',
            role: 'client',
            name: '另一个库',
            packageKey: 'custom-mcp-' + 'a'.repeat(40),
            installationId: id(401),
            componentId: 'mcp:linkeemem',
            connected: true,
            memoryLibrary: true
          },
          {
            kind: 'discovered',
            role: 'client',
            name: '独立记忆',
            url: 'https://memory.example.org/mcp'
          }
        ]
      } as never;
    return { import: true, catalog: true } as never;
  });
  mount('/market/mcp');
  const embedded = (await screen.findByText('LinKeeMem', { exact: true })).closest('li')!;
  expect(within(embedded).getByText('Server')).toBeTruthy();
  expect(within(embedded).getByText('Client')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'LinKeeMem' })).toBeNull();
  const external = screen.getByText('独立记忆', { exact: true }).closest('li')!;
  expect(within(external).getByText('Client')).toBeTruthy();
  expect(within(external).queryByText('Server')).toBeNull();
  expect(screen.getByRole('link', { name: '管理服务' }).getAttribute('href')).toBe(
    '/market/plugins?plugin=linkeemem'
  );
  fireEvent.click(screen.getByRole('button', { name: '配置客户端' }));
  expect(((await screen.findByLabelText('服务地址')) as HTMLInputElement).value).toBe(
    'https://memory.example.org/mcp'
  );
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('独立记忆');
  expect(pluginApiCommand).not.toHaveBeenCalled();
});

it('prioritizes community authentication until the linked account qualifies, then opens the three markets', async () => {
  const pkg = {
    packageKey: '@keeco/bundle-lingji-community',
    hostKey: 'lingji-community',
    name: '灵玑社区',
    digest: 'community',
    components: []
  };
  let canPublish = false;
  const path = '/market/plugins?plugin=%40keeco%2Fbundle-lingji-community';
  vi.mocked(pluginApiGet).mockImplementation(async (url) => {
    if (url.endsWith('/packages')) return { packages: [pkg] } as never;
    if (url.endsWith('/installations'))
      return [{ installation: { id: id(91), observedState: 'active' }, revision: pkg }] as never;
    if (url.endsWith('/lingji-community'))
      return {
        enabled: true,
        credentialStorage: true,
        attribution: 'KeeCo用户<reader>',
        settingsUrl: 'https://ops.linkee.ac.cn/admin/publish/tokens',
        authorizationRequest: null,
        authorizationNotice: null,
        account: { id: id(82), username: 'reader' },
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        authorization: { state: 'verified', canPublish, scopes: ['skills:publish'] }
      } as never;
    if (url.endsWith('/community')) return { configured: true, plugins: [] } as never;
    return { import: false, catalog: true } as never;
  });
  mount(path);
  const account = await screen.findByRole('region', { name: '账号与授权' });
  const market = await screen.findByRole('navigation', { name: '社区市场' });
  expect(account.compareDocumentPosition(market) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(account).getByRole('link', { name: '前往社区实名认证' }).getAttribute('href')).toBe(
    'https://ops.linkee.ac.cn/admin/publish/profile'
  );
  canPublish = true;
  fireEvent.click(within(account).getByRole('button', { name: '重新核验' }));
  await screen.findByText('社区身份已核验');
  const updatedMarket = screen.getByRole('navigation', { name: '社区市场' });
  expect(
    updatedMarket.compareDocumentPosition(screen.getByRole('region', { name: '账号与授权' })) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    within(updatedMarket)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
  ).toEqual([
    '/market/skills?view=community',
    '/market/plugins?view=community',
    '/market/agents?view=community'
  ]);
  fireEvent.click(within(updatedMarket).getByRole('link', { name: /PluginHub/ }));
  await screen.findByText('此分类暂无可用内容');
  expect(screen.queryByRole('button', { name: '向社区投稿' })).toBeNull();
});
