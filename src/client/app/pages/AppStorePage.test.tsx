import type { AppStoreInstallation } from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appStoreApi, type AppStoreDetail } from '../../shared/api/appStore';
import AppStorePage from './AppStorePage';
const hostSource = vi.hoisted(() => ({
  agents: [] as import('@keeco/contracts').ExternalAgentAvailability[]
}));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: (enabled: boolean) => ({
    data: enabled ? { agents: hostSource.agents } : undefined,
    loading: false,
    settled: true,
    error: undefined,
    refresh: vi.fn()
  })
}));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<object>()),
  apiGet: vi.fn()
}));

const auth = vi.hoisted(() => ({
  user: { kind: 'local-owner', ownerId: 'owner-one', accountId: '' },
  status: 'authenticated'
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => auth }));
vi.mock('@keeco/components/advanced/ProPageContainer', () => ({
  ProPageContainer: ({ children }: { children: React.ReactNode }) => <main>{children}</main>
}));
vi.mock('../../shared/api/appStore', () => ({
  appStoreApi: {
    browse: vi.fn(),
    detail: vi.fn(),
    installations: vi.fn(),
    installation: vi.fn(),
    usage: vi.fn(),
    uninstallImpact: vi.fn(),
    initialize: vi.fn(),
    open: vi.fn(),
    plan: vi.fn(),
    commit: vi.fn(),
    control: vi.fn()
  }
}));

const item = {
  installAvailable: false,
  item: {
    id: 'store-item',
    kind: 'external-app',
    name: '飞书',
    summary: '',
    publisherName: 'KeeCo'
  },
  version: {
    id: 'store-version',
    label: '1.0',
    manifest: {
      hosts: ['desktop', 'web'],
      capabilities: [
        {
          key: 'calendar',
          name: '日历读取',
          systemApp: 'agenda',
          role: 'source',
          operations: ['list-calendars', 'read-events']
        }
      ],
      permissions: []
    }
  }
} as unknown as AppStoreDetail;
const installation: AppStoreInstallation = {
  id: '019f0000-0000-7000-8000-000000000001',
  owner: { kind: 'local-owner', id: '019f0000-0000-7000-8000-000000000002' },
  itemId: item.item.id,
  versionPolicy: 'fixed',
  desiredState: 'enabled',
  realizationState: 'ready',
  controlRevision: 1,
  effectiveRevisionId: '019f0000-0000-7000-8000-000000000003',
  admissionOpen: true,
  operationId: '019f0000-0000-7000-8000-000000000004',
  createdAt: '2026-10-31T00:00:00.000Z',
  updatedAt: '2026-10-31T00:00:00.000Z'
};

function mount(path = '/market?category=external-app') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Tree = () => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <AppStorePage />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
  const result = render(<Tree />);
  return { ...result, client, refresh: () => result.rerender(<Tree />) };
}

it('preserves the legacy template route without falling back to the application catalog', async () => {
  mount('/market/templates');
  expect(screen.getByRole('heading', { name: '模板' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('插件已停用或暂不可用');
  expect(screen.queryByRole('tab', { name: '全部' })).toBeNull();
  expect(appStoreApi.browse).not.toHaveBeenCalled();
});

it.each(['agent', 'skill', 'workflow', 'model', 'plugin'] as const)(
  'opens a legacy %s detail without treating its composition as a removed navigation category',
  async (kind) => {
    const detail = { ...item, item: { ...item.item, kind, name: '资料整理应用' } };
    vi.mocked(appStoreApi.detail).mockResolvedValue(detail);
    mount('/market?category=all&item=store-item');
    await screen.findByRole('heading', { name: '资料整理应用' });
    fireEvent.click(screen.getByRole('tab', { name: '安装信息' }));
    expect(await screen.findByText('独立应用', { exact: true })).toBeDefined();
    expect(screen.queryByRole('tab', { name: '独立应用' })).toBeNull();
  }
);

it('returns from the brand deep link to templates without losing the application context', () => {
  mount('/market/templates?panel=brands&item=documents');
  expect(screen.getByRole('heading', { name: '品牌' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回模板' }));
  expect(screen.getByRole('heading', { name: '模板' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '返回应用详情' })).toBeTruthy();
});

it('opens templates from the built-in documents application and returns to the same detail', async () => {
  const documents = {
    ...item,
    item: { ...item.item, id: 'documents', kind: 'system-app', name: '文档' },
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        capabilities: [
          {
            key: 'documents',
            name: '文档',
            systemApp: 'documents',
            role: 'native',
            operations: ['read']
          }
        ]
      }
    }
  } as AppStoreDetail;
  vi.mocked(appStoreApi.detail).mockResolvedValue(documents);
  vi.mocked(appStoreApi.browse).mockResolvedValue([documents]);
  vi.mocked(appStoreApi.installations).mockResolvedValue([]);
  mount('/market?category=builtin-app&item=documents&search=文档');
  fireEvent.click(await screen.findByRole('button', { name: '模板' }));
  expect(screen.getByRole('heading', { name: '模板' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('插件已停用或暂不可用');
  fireEvent.click(screen.getByRole('button', { name: '返回应用详情' }));
  expect(await screen.findByRole('heading', { name: '文档' })).toBeTruthy();
});
beforeEach(() => {
  hostSource.agents = [];
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    available: true,
    records: [],
    nextCursor: null
  });
  auth.user.kind = 'local-owner';
  auth.user.accountId = '';
  auth.user.ownerId = 'owner-one';
  vi.mocked(appStoreApi.browse).mockResolvedValue([item]);
  vi.mocked(appStoreApi.installations).mockResolvedValue([]);
  vi.mocked(appStoreApi.detail).mockResolvedValue(item);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation,
    operation: { phase: 'succeeded' },
    candidate: null,
    effective: null
  } as never);
});

it('prepares each Web account before browsing and retries failed preparation', async () => {
  auth.user.kind = 'account';
  auth.user.accountId = 'account-one';
  vi.mocked(appStoreApi.initialize).mockRejectedValueOnce(new Error('目录准备失败'));
  const view = mount();
  expect(await screen.findByText('目录准备失败')).toBeTruthy();
  expect(appStoreApi.browse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('link', { name: /飞书/ });
  await view.client.invalidateQueries({ queryKey: ['app-store', 'account:account-one', 'items'] });
  expect(appStoreApi.initialize).toHaveBeenCalledTimes(2);
  auth.user.accountId = 'account-two';
  view.refresh();
  await waitFor(() => expect(appStoreApi.initialize).toHaveBeenCalledTimes(3));
});

it.each([
  ['external-app', 'external'],
  ['os-app', 'os'],
  ['builtin-app', 'builtin']
] as const)('uses verified application positioning in the %s view', async (category, position) => {
  const entry = {
    ...item,
    item: { ...item.item, kind: 'skill', name: '组合资料应用' },
    application: { position, display: 'application', domains: [] },
    productManaged: false,
    compositionTypes: ['skill']
  } as AppStoreDetail;
  vi.mocked(appStoreApi.browse).mockResolvedValue([entry]);
  mount(`/market?category=${category}`);
  expect(await screen.findByRole('link', { name: /组合资料应用/ })).toBeTruthy();
});

it('retains an installed external application whose historical kind is skill', async () => {
  const entry = {
    ...item,
    item: { ...item.item, kind: 'skill', name: '组合资料应用' },
    application: { position: 'external', display: 'application', domains: [] },
    productManaged: false
  } as AppStoreDetail;
  vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
  vi.mocked(appStoreApi.detail).mockResolvedValue(entry);
  mount('/market?category=external-app&status=installed');
  expect(await screen.findByRole('link', { name: /组合资料应用/ })).toBeTruthy();
});

function builtinEntry(domain: string, name: string): AppStoreDetail {
  return {
    ...item,
    item: { ...item.item, id: `builtin-${domain}`, kind: 'system-app', name },
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        capabilities: [
          { key: domain, name, systemApp: domain, role: 'native', operations: ['read'] }
        ]
      }
    }
  };
}

describe('app-store product discovery', () => {
  const entries = [
    builtinEntry('agenda', '日程'),
    builtinEntry('meeting', '会议'),
    builtinEntry('documents', '文档'),
    builtinEntry('projects', '项目与代码'),
    builtinEntry('future-domain', '新增领域')
  ];
  it('shows all real products without decorative covers or a hidden source restriction', async () => {
    vi.mocked(appStoreApi.browse).mockResolvedValue(entries);
    mount('/market');
    for (const entry of entries)
      expect(await screen.findByRole('link', { name: new RegExp(entry.item.name) })).toBeTruthy();
    expect(screen.queryAllByRole('img', { name: /概念封面$/ })).toHaveLength(0);
    expect(appStoreApi.browse).toHaveBeenCalledWith('', undefined, expect.any(AbortSignal), {
      after: undefined
    });
  });
  it('filters by real capabilities and restores the complete catalog', async () => {
    vi.mocked(appStoreApi.browse).mockResolvedValue(entries);
    mount('/market');
    await screen.findByRole('link', { name: /日程/ });
    fireEvent.click(screen.getByRole('link', { name: '内容创作' }));
    expect(await screen.findByRole('link', { name: /文档/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /日程/ })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '全部' }));
    expect(await screen.findByRole('link', { name: /日程/ })).toBeTruthy();
  });
  it('preserves keyboard navigation and focus when returning from a product detail', async () => {
    vi.mocked(appStoreApi.browse).mockResolvedValue(entries);
    vi.mocked(appStoreApi.detail).mockResolvedValue(entries[0]!);
    mount('/market');
    const link = await screen.findByRole('link', { name: /日程/ });
    fireEvent.keyDown(link, { key: ' ' });
    await screen.findByRole('heading', { name: '日程' });
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    await screen.findByRole('link', { name: /日程/ });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /日程/ }));
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('shows host applications in the same catalog and limits My applications to detected programs', async () => {
  hostSource.agents = [
    {
      provider: 'codex',
      name: 'Codex',
      aliases: [],
      installed: false,
      available: false,
      state: 'not-installed',
      message: '未安装',
      installationUrl: 'https://example.test/install',
      authentication: 'not-checked'
    }
  ];
  vi.mocked(appStoreApi.browse).mockResolvedValue([builtinEntry('documents', '文档')]);
  mount('/market');
  expect(await screen.findByRole('article', { name: '文档' })).toBeTruthy();
  expect(await screen.findByRole('article', { name: 'Codex' })).toBeTruthy();
  expect(appStoreApi.commit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: '我的应用' }));
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Codex' })).toBeNull());
});
it('opens a ready product from its card through the checked installation action', async () => {
  const document = builtinEntry('documents', '文档');
  const ready = { ...installation, itemId: document.item.id };
  vi.mocked(appStoreApi.browse).mockResolvedValue([document]);
  vi.mocked(appStoreApi.installations).mockResolvedValue([ready]);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation: ready,
    operation: { phase: 'succeeded' },
    actions: { openAvailable: true },
    effective: null,
    candidate: null
  } as never);
  vi.mocked(appStoreApi.open).mockResolvedValue({ path: '/files?type=document' } as never);
  mount('/market');
  const card = await screen.findByRole('article', { name: '文档' });
  const open = await within(card).findByRole('button', { name: '打开' });
  fireEvent.click(open);
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledWith(ready.id));
  expect(appStoreApi.plan).not.toHaveBeenCalled();
  expect(appStoreApi.commit).not.toHaveBeenCalled();
});

describe('actual app-store presentation states', () => {
  it('installs from a separate card control and opens the returned pending installation', async () => {
    const available = { ...item, installAvailable: true, installationHosts: ['desktop' as const] };
    const pending = { ...installation, realizationState: 'pending' as const, admissionOpen: false };
    vi.mocked(appStoreApi.browse).mockResolvedValue([available]);
    vi.mocked(appStoreApi.detail).mockResolvedValue(available);
    vi.mocked(appStoreApi.installations)
      .mockResolvedValueOnce([])
      .mockImplementation(() => new Promise(() => {}));
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      installation: pending,
      operation: { phase: 'pending' },
      candidate: null,
      effective: null
    } as never);
    vi.mocked(appStoreApi.plan).mockResolvedValue({
      id: 'plan',
      installationId: null,
      expectedRevision: 0
    } as never);
    vi.mocked(appStoreApi.commit).mockImplementation(async () => {
      return { installation: pending };
    });
    mount();
    const link = await screen.findByRole('link', { name: /飞书/ });
    const button = screen.getByRole('button', { name: '安装' });
    expect(link.contains(button)).toBe(false);
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await screen.findByRole('tab', { name: '安装信息', selected: true });
    await screen.findByRole('heading', { name: '飞书' });
    expect(screen.getAllByText('安装中').length).toBeGreaterThan(0);
    expect(screen.queryByText('此安装记录不可用')).toBeNull();
    expect(screen.queryByText('尚无安装记录')).toBeNull();
    expect((screen.getByRole('button', { name: '卸载' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it.each([
    ['pending', '安装中'],
    ['ready', '访问已关闭'],
    ['failed', '安装失败'],
    ['disabled', null],
    ['uninstalling', '卸载中']
  ] as const)(
    'keeps %s receipts consistent between OS catalog and detail even when installation is unavailable',
    async (state, label) => {
      const osApp = {
        ...item,
        item: { ...item.item, kind: 'os-app', name: '日历' },
        installAvailable: false
      } as AppStoreDetail;
      vi.mocked(appStoreApi.browse).mockResolvedValue([osApp]);
      vi.mocked(appStoreApi.detail).mockResolvedValue(osApp);
      vi.mocked(appStoreApi.installations).mockResolvedValue([
        { ...installation, realizationState: state, admissionOpen: false }
      ]);
      const view = mount('/market/os-apps');
      const row = await screen.findByRole('link', { name: /日历/ });
      await waitFor(() =>
        expect(
          row.closest('article')?.querySelector('.app-store-product-state')?.textContent || null
        ).toBe(label)
      );
      fireEvent.click(row);
      await screen.findByRole('heading', { name: '日历' });
      expect(view.container.querySelector('.app-store-detail-status')?.textContent ?? null).toBe(
        label
      );
      expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
    }
  );
  it('browses an OS source and its scope without offering installation or builtin execution', async () => {
    const osApp = {
      ...item,
      item: { ...item.item, kind: 'os-app', name: '短信', summary: '由用户在系统短信界面发送。' },
      installAvailable: false,
      version: {
        ...item.version,
        manifest: {
          ...item.version.manifest,
          hosts: ['mobile'],
          capabilities: [
            {
              key: 'sms',
              name: '撰写短信',
              systemApp: 'sessions',
              role: 'delivery',
              operations: ['sms.compose']
            }
          ]
        }
      }
    } as AppStoreDetail;
    vi.mocked(appStoreApi.browse).mockResolvedValue([osApp]);
    vi.mocked(appStoreApi.detail).mockResolvedValue(osApp);
    mount('/market/os-apps');
    const row = await screen.findByRole('link', { name: /短信/ });
    expect(row.querySelector('.app-store-row-status')).toBeNull();
    expect(appStoreApi.browse).toHaveBeenCalledWith('', 'os-app', expect.any(AbortSignal), {
      after: undefined
    });
    fireEvent.click(row);
    await screen.findByRole('heading', { name: '短信' });
    expect(screen.getByText('暂不支持安装')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
    expect((screen.getByRole('button', { name: '安装' }) as HTMLButtonElement).disabled).toBe(true);
    expect(appStoreApi.open).not.toHaveBeenCalled();
  });
  it('keeps explicit built-in source filtering separate from OS apps', async () => {
    const builtin = {
      ...item,
      item: { ...item.item, kind: 'system-app', name: '日程' }
    } as AppStoreDetail;
    vi.mocked(appStoreApi.browse).mockResolvedValue([builtin]);
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    mount('/market?category=builtin-app');
    const link = await screen.findByRole('link', { name: /日程/ });
    expect(
      screen.getByRole('combobox', { name: '应用来源' }).closest('.ant-select')?.textContent
    ).toContain('内置应用');
    expect(appStoreApi.browse).toHaveBeenCalledWith('', 'builtin-app', expect.any(AbortSignal), {
      after: undefined
    });
    fireEvent.click(link);
    await screen.findByRole('heading', { name: '日程' });
    fireEvent.click(screen.getByRole('tab', { name: '应用信息' }));
    expect(screen.getByText('内置应用')).toBeTruthy();
  });
  it('shows the OS category as honestly empty without offering built-in initialization', async () => {
    vi.mocked(appStoreApi.browse).mockResolvedValue([]);
    mount('/market/os-apps');
    expect(await screen.findByText('暂无已发布应用')).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: '应用来源' }).closest('.ant-select')?.textContent
    ).toContain('系统应用');
    expect(appStoreApi.browse).toHaveBeenCalledWith('', 'os-app', expect.any(AbortSignal), {
      after: undefined
    });
    expect(screen.queryByRole('button', { name: '初始化应用目录' })).toBeNull();
  });
  it('normalizes obsolete builtin installation filters and keeps OS browsing separate', async () => {
    const builtin = {
      ...item,
      item: { ...item.item, kind: 'system-app', name: '日程' }
    } as AppStoreDetail;
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    vi.mocked(appStoreApi.browse).mockImplementation(async (_search, category) =>
      category === 'builtin-app' ? [builtin] : []
    );
    mount('/market?category=builtin-app&view=installed&status=uninstalled');
    expect(await screen.findByRole('link', { name: /日程/ })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: '安装状态' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '已安装' })).toBeNull();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '应用来源' }));
    fireEvent.click(
      await screen.findByText('系统应用', { selector: '.ant-select-item-option-content' })
    );
    expect(await screen.findByText('暂无已发布应用')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /日程/ })).toBeNull();
  });
  it('requests a category independently when other categories occupy the first 100 items', async () => {
    const otherKinds = Array.from(
      { length: 100 },
      (_, index) =>
        ({
          ...item,
          item: { ...item.item, id: `other-${index}`, kind: 'agent', name: `Agent ${index}` }
        }) as AppStoreDetail
    );
    vi.mocked(appStoreApi.browse).mockImplementation(async (_search, kind) =>
      kind === 'external-app' ? [item] : otherKinds
    );
    mount('/market?category=all');
    await screen.findByRole('link', { name: /Agent 0/ });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '应用来源' }));
    fireEvent.click(
      await screen.findByText('外部应用', { selector: '.ant-select-item-option-content' })
    );
    expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
  });
  it('retains an installation when its catalog item is absent and revoked detail is unreadable', async () => {
    vi.mocked(appStoreApi.browse).mockResolvedValue([]);
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    vi.mocked(appStoreApi.detail).mockRejectedValue(new Error('目录版本已撤销'));
    vi.mocked(appStoreApi.installation).mockRejectedValue(new Error('安装详情暂不可读'));
    mount('/market?category=external-app&view=installed');
    const link = await screen.findByRole('link', { name: /目录信息无法读取/ });
    expect(screen.queryByText('尚无安装记录')).toBeNull();
    expect(link.textContent).not.toContain('已安装');
    fireEvent.click(link);
    expect(await screen.findByText('安装详情读取失败')).toBeTruthy();
    expect(screen.getByText('已安装')).toBeTruthy();
    expect(screen.queryByText('尚未生效')).toBeNull();
  });
  it('keeps the effective version unknown on installation detail failure and recovers on retry', async () => {
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    vi.mocked(appStoreApi.installation).mockRejectedValue(new Error('详情暂不可读'));
    mount('/market?category=external-app&item=store-item');
    await screen.findByRole('heading', { name: '飞书' });
    fireEvent.click(screen.getByRole('tab', { name: '安装信息' }));
    expect(await screen.findByText('安装详情读取失败')).toBeTruthy();
    expect(screen.queryByText('尚未生效')).toBeNull();
    expect(screen.getByText('未知')).toBeTruthy();
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      installation,
      operation: {},
      candidate: null,
      effective: null
    } as never);
    fireEvent.click(
      within(screen.getByRole('tabpanel', { name: '安装信息' })).getByRole('button', {
        name: '重试'
      })
    );
    expect(await screen.findByText('尚未生效')).toBeTruthy();
  });
  it('uses real detail declarations, preserves the search on return and offers no unsupported install action', async () => {
    mount('/market?category=external-app&search=日程');
    const link = await screen.findByRole('link', { name: /飞书/ });
    fireEvent.keyDown(link, { key: ' ' });
    expect(await screen.findByRole('heading', { name: '飞书' })).toBeTruthy();
    expect(screen.getByText('日历读取')).toBeTruthy();
    expect(screen.getByText('读取日历列表').tagName).toBe('LI');
    expect(screen.getByText('读取日程').tagName).toBe('LI');
    expect((screen.getByRole('button', { name: /^安装$/ }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(await screen.findByDisplayValue('日程')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /飞书/ })).toBe(document.activeElement)
    );
    expect(appStoreApi.initialize).not.toHaveBeenCalled();
  });
  it('keeps read failures distinct from empty results and retries the same search', async () => {
    vi.mocked(appStoreApi.browse).mockRejectedValueOnce(new Error('目录服务不可用'));
    mount('/market?category=external-app&search=日程');
    expect(await screen.findByText('应用目录读取失败')).toBeTruthy();
    expect(screen.queryByText('没有匹配的应用')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
    expect(vi.mocked(appStoreApi.browse).mock.calls.every(([search]) => search === '日程')).toBe(
      true
    );
  });
  it('does not label declaration-only catalog entries as installed', async () => {
    mount('/market?category=external-app&view=installed');
    expect(await screen.findByText('没有匹配的应用')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /飞书/ })).toBeNull();
    expect(appStoreApi.initialize).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
  });
  it('keeps protocol-only installations out of application results without deleting them', async () => {
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    vi.mocked(appStoreApi.detail).mockResolvedValue({ ...item, catalogListed: false });
    mount('/market?category=external-app&status=installed');
    expect(await screen.findByText('没有匹配的应用')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /飞书/ })).toBeNull();
    expect(appStoreApi.control).not.toHaveBeenCalled();
  });
  it('does not turn failed installation reads into an empty installed list', async () => {
    vi.mocked(appStoreApi.installations).mockRejectedValue(new Error('安装服务不可用'));
    mount('/market?category=external-app&view=installed');
    expect(await screen.findByText('安装信息读取失败')).toBeTruthy();
    expect(screen.queryByText('尚无安装记录')).toBeNull();
  });
  it('does not announce an uninstalled state before installation reads finish', async () => {
    vi.mocked(appStoreApi.installations).mockImplementation(() => new Promise(() => {}));
    mount();
    expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
    expect(screen.getByText('读取安装状态')).toBeTruthy();
    expect(screen.queryByText('未安装')).toBeNull();
  });
  it('does not reuse private catalog content when the trusted owner changes', async () => {
    const view = mount();
    expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
    vi.mocked(appStoreApi.browse).mockImplementation(() => new Promise(() => {}));
    auth.user.ownerId = 'owner-two';
    view.refresh();
    expect(screen.queryByRole('link', { name: /飞书/ })).toBeNull();
    expect(await screen.findByText('读取中')).toBeTruthy();
  });
});

it('uses the current host probe despite an old ready receipt, and recovers after refresh', async () => {
  let available = false;
  const builtin = () =>
    ({
      ...item,
      item: { ...item.item, kind: 'system-app', name: '日程' },
      installAvailable: available
    }) as AppStoreDetail;
  vi.mocked(appStoreApi.detail).mockImplementation(async () => builtin());
  vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation,
    operation: { phase: 'succeeded' },
    effective: { version: { id: 'retained-version', label: '2026.11.01.1' } }
  } as never);
  const view = mount('/market?category=builtin-app&item=store-item');
  await screen.findByRole('heading', { name: '日程' });
  expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
  expect(screen.queryByText('已就绪')).toBeNull();
  expect(screen.getByText('日程宿主暂不可用。')).toBeTruthy();
  expect(await screen.findByText('生效版本：2026.11.01.1')).toBeTruthy();
  available = true;
  fireEvent.click(screen.getByRole('button', { name: '刷新状态' }));
  expect(await screen.findByRole('button', { name: '打开' })).toBeTruthy();
  expect(screen.queryByText('已就绪')).toBeNull();
  view.unmount();
});

it('reads version content safely, expands in place, omits media and retains permission navigation', async () => {
  const body = '<script>window.bad = true</script>\n\n' + '长正文'.repeat(400);
  const rich = {
    ...item,
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        presentation: {
          summary: '版本摘要',
          body,
          releaseNotes: '真实更新',
          media: [
            {
              url: '/app-store/agenda/2026.11.01.2/create-event.png',
              alt: '新建日程',
              host: 'desktop'
            }
          ],
          capabilityNotes: [{ capabilityKey: 'calendar', text: '日历读取需要外部授权' }]
        }
      }
    }
  } as AppStoreDetail;
  vi.mocked(appStoreApi.detail).mockResolvedValue(rich);
  const { container } = mount('/market?category=external-app&item=store-item');
  expect(await screen.findByText('版本摘要')).toBeTruthy();
  expect(container.querySelector('script')).toBeNull();
  expect(screen.getByText('日历读取需要外部授权')).toBeTruthy();
  expect(screen.getByRole('tab', { name: '功能介绍' }).getAttribute('aria-selected')).toBe('true');
  const introduction = screen.getByRole('region', { name: '功能介绍' });
  const features = screen.getByRole('region', { name: '主要功能' });
  expect(
    introduction.compareDocumentPosition(features) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(screen.queryByRole('region', { name: '页面预览' })).toBeNull();
  expect(screen.queryByRole('img', { name: '新建日程' })).toBeNull();
  expect(
    within(screen.getByRole('complementary', { name: '应用信息' })).getByText('支持平台')
  ).toBeTruthy();
  const expand = screen.getByRole('button', { name: '展开正文' });
  fireEvent.click(expand);
  expect(screen.getByRole('button', { name: '收起正文' }).getAttribute('aria-expanded')).toBe(
    'true'
  );
  fireEvent.click(screen.getByRole('tab', { name: '权限声明' }));
  expect(await screen.findByText('未提供权限声明，授权要求未知。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '安装' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '安装信息' }));
  expect(screen.getByText('支持平台')).toBeTruthy();
  expect(screen.getByRole('button', { name: '安装' })).toBeTruthy();
});
it('omits absent publication sections without losing capabilities', async () => {
  const rich = {
    ...item,
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        presentation: { media: [{ url: '/app-store/test.png', alt: '页面预览', host: 'desktop' }] }
      }
    }
  } as AppStoreDetail;
  vi.mocked(appStoreApi.detail).mockResolvedValue(rich);
  mount('/market?category=external-app&item=store-item');
  await screen.findByRole('heading', { name: '飞书' });
  expect(screen.queryByRole('heading', { name: '更新内容' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '支持' })).toBeNull();
  expect(screen.getByText('日历读取')).toBeTruthy();
  expect(screen.queryByAltText('页面预览')).toBeNull();
});

it('opens the real prepared todos application with its own capabilities and rich content', async () => {
  const todos = {
    ...item,
    item: { ...item.item, kind: 'system-app', name: '待办' },
    installAvailable: true,
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        permissions: ['todos.read', 'todos.create', 'todos.update'],
        capabilities: [
          {
            key: 'todos',
            name: '待办',
            systemApp: 'todos',
            role: 'native',
            operations: ['list', 'create', 'update']
          }
        ],
        presentation: {
          summary: '个人待办',
          body: '已有待办保存在本机。',
          releaseNotes: '接通读取、新建和更新。',
          capabilityNotes: [],
          media: []
        }
      }
    }
  } as unknown as AppStoreDetail;
  vi.mocked(appStoreApi.detail).mockResolvedValue(todos);
  vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation,
    operation: { phase: 'succeeded' }
  } as never);
  vi.mocked(appStoreApi.open).mockResolvedValue({ path: '/?homeView=todos' });
  mount('/market?category=builtin-app&item=store-item');
  await screen.findByText('已有待办保存在本机。');
  fireEvent.click(screen.getByRole('button', { name: '打开' }));
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledWith(installation.id));
  expect(screen.queryByText('应用入口暂不可用。')).toBeNull();
});

it.each([
  ['meeting', '会议', ['read', 'capture', 'organize', 'research']],
  [
    'projects',
    '项目与代码',
    ['read', 'create', 'manage', 'files.read', 'files.write', 'execute', 'git']
  ],
  ['directory', '成员与通讯录', ['read', 'create', 'update', 'delete']],
  ['data', '数据', ['query', 'table.rows', 'workspace.prepare']],
  ['documents', '文档', ['read', 'create', 'edit', 'review', 'export', 'templates', 'defaults']]
])(
  'exposes the prepared %s actions and its real application permission catalog',
  async (domain, name, operations) => {
    const ids = (operations as string[]).map((operation) => `${domain}.${operation}`);
    const builtin = {
      ...item,
      item: { ...item.item, kind: 'system-app', name },
      installAvailable: true,
      version: {
        ...item.version,
        manifest: {
          ...item.version.manifest,
          permissions: ids,
          capabilities: [{ key: domain, name, role: 'native', systemApp: domain, operations }]
        }
      }
    } as AppStoreDetail;
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      installation,
      operation: { phase: 'succeeded' }
    } as never);
    vi.mocked(apiGet).mockResolvedValue({
      capabilities: ids.map((id) => ({
        id,
        title: id,
        description: '',
        domain: name,
        registered: true,
        contexts: [],
        enabled: false,
        configured: false,
        definitionDigest: 'definition'
      }))
    });
    mount('/market?category=builtin-app&item=store-item');
    await screen.findByRole('button', { name: '打开' });
    expect(screen.queryByRole('button', { name: '安装' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '权限声明' }));
    await waitFor(() =>
      expect(apiGet).toHaveBeenCalledWith(
        '/api/v1/app-store/items/store-item/permissions',
        expect.anything()
      )
    );
    for (const id of ids)
      expect(await screen.findByRole('combobox', { name: `${id}的授权方式` })).toBeTruthy();
  }
);

it('opens the server-returned installation after installing from the catalog', async () => {
  const installable = { ...item, installAvailable: true, installationHosts: ['desktop' as const] };
  vi.mocked(appStoreApi.browse).mockResolvedValue([installable]);
  vi.mocked(appStoreApi.detail).mockResolvedValue(installable);
  vi.mocked(appStoreApi.plan).mockResolvedValue({
    id: 'plan',
    installationId: null,
    expectedRevision: 0
  } as never);
  vi.mocked(appStoreApi.commit).mockImplementation(async () => {
    vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
    return { installation };
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '安装' }));
  await screen.findByRole('tab', { name: '安装信息', selected: true });
  expect(screen.getByRole('heading', { name: '飞书' })).toBeTruthy();
  expect(screen.getByText('本机安装')).toBeTruthy();
});

it('requires an explicit instance choice before managing multiple installations', async () => {
  vi.mocked(appStoreApi.installations).mockResolvedValue([
    installation,
    {
      ...installation,
      id: '019f0000-0000-7000-8000-000000000099',
      owner: { kind: 'enterprise', id: '019f0000-0000-7000-8000-000000000098' }
    }
  ]);
  mount('/market?category=external-app&item=store-item');
  const choice = await screen.findByRole('combobox', { name: '安装实例' });
  expect(choice).toBeTruthy();
  expect(appStoreApi.control).not.toHaveBeenCalled();
  fireEvent.mouseDown(choice);
  fireEvent.click(await screen.findByText(/企业提供 ·/));
  await waitFor(() =>
    expect(appStoreApi.installation).toHaveBeenCalledWith(
      '019f0000-0000-7000-8000-000000000099',
      expect.any(AbortSignal)
    )
  );
});

it('keeps earlier pages when loading more fails and retries from the same cursor', async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    ...item,
    item: { ...item.item, id: `entry-${index}`, name: `应用 ${index}` }
  }));
  const next = { ...item, item: { ...item.item, id: 'last-entry', name: '后续应用' } };
  vi.mocked(appStoreApi.browse)
    .mockResolvedValueOnce(firstPage)
    .mockRejectedValueOnce(new Error('分页读取失败'))
    .mockResolvedValueOnce([next]);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  await screen.findByText('分页读取失败');
  expect(screen.getByRole('link', { name: /应用 0/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试加载' }));
  await screen.findByRole('link', { name: /后续应用/ });
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
  expect(vi.mocked(appStoreApi.browse).mock.calls[2]![3]).toMatchObject({ after: 'entry-99' });
});

it('opens legacy catalog links with a valid detail tab', async () => {
  mount('/market?category=external-app&item=store-item&tab=plugins');
  await screen.findByRole('tab', { name: '功能介绍', selected: true });
  expect(screen.getByText('日历读取')).toBeTruthy();
});

it('restores the installation row focus after returning to a directly opened installed list', async () => {
  vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
  mount('/market?category=external-app&status=installed');
  fireEvent.click(await screen.findByRole('link', { name: /飞书/ }));
  await screen.findByRole('heading', { name: '飞书' });
  fireEvent.click(screen.getByRole('button', { name: '返回' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /飞书/ }))
  );
});

it('retains cached catalog rows and provides retry when refreshing the last page fails', async () => {
  const { client } = mount();
  await screen.findByRole('link', { name: /飞书/ });
  vi.mocked(appStoreApi.browse).mockRejectedValueOnce(new Error('刷新失败'));
  await client.invalidateQueries({ queryKey: ['app-store'] });
  await screen.findByText('刷新失败');
  expect(screen.getByRole('link', { name: /飞书/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  await waitFor(() => expect(screen.queryByText('刷新失败')).toBeNull());
});

it('keeps installation drafts mounted when catalog or installation-list background refresh fails', async () => {
  vi.mocked(appStoreApi.installations).mockResolvedValue([installation]);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation,
    operation: { phase: 'succeeded' },
    candidate: null,
    effective: {
      revision: { id: installation.effectiveRevisionId },
      version: { id: item.version.id, label: '1.0' },
      plan: {
        id: 'effective-plan',
        itemId: item.item.id,
        versionId: item.version.id,
        host: 'desktop',
        versionPolicy: 'fixed',
        graph: [
          {
            itemId: item.item.id,
            versionId: item.version.id,
            manifest: {
              capabilities: [],
              permissions: [],
              configuration: [{ key: 'language', kind: 'string', required: true }]
            },
            settings: { language: 'zh' }
          }
        ]
      }
    }
  } as never);
  const { client } = mount(
    `/market?category=external-app&item=store-item&installation=${installation.id}&tab=installations`
  );
  fireEvent.change(await screen.findByRole('textbox', { name: 'language' }), {
    target: { value: 'draft-en' }
  });
  vi.mocked(appStoreApi.detail).mockRejectedValueOnce(new Error('目录刷新失败'));
  await client.invalidateQueries({ queryKey: ['app-store', 'local-owner:owner-one', 'detail'] });
  await screen.findByText('目录刷新失败');
  expect((screen.getByRole('textbox', { name: 'language' }) as HTMLInputElement).value).toBe(
    'draft-en'
  );
  vi.mocked(appStoreApi.installations).mockRejectedValueOnce(new Error('安装列表刷新失败'));
  await client.invalidateQueries({
    queryKey: ['app-store', 'local-owner:owner-one', 'installations']
  });
  await screen.findByText('安装列表刷新失败');
  expect((screen.getByRole('textbox', { name: 'language' }) as HTMLInputElement).value).toBe(
    'draft-en'
  );
  expect((screen.getByRole('button', { name: '检查变更' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});

it.each(['catalog', 'installations'] as const)(
  'blocks native opening after a cached %s read fails and restores it after recovery',
  async (failure) => {
    const builtin = { ...builtinEntry('agenda', '日程'), installAvailable: true };
    const prepared = { ...installation, itemId: builtin.item.id };
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    vi.mocked(appStoreApi.installations).mockResolvedValue([prepared]);
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      installation: prepared,
      operation: { phase: 'succeeded' },
      candidate: null,
      effective: null
    } as never);
    const view = mount(`/market?category=builtin-app&item=${builtin.item.id}`);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '打开' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
    if (failure === 'catalog')
      vi.mocked(appStoreApi.detail).mockRejectedValue(new Error('目录暂不可读'));
    else vi.mocked(appStoreApi.installations).mockRejectedValue(new Error('安装暂不可读'));
    await view.client.invalidateQueries({ queryKey: ['app-store'] });
    await screen.findByText(failure === 'catalog' ? '目录暂不可读' : '安装暂不可读');
    const open = screen.queryByRole('button', { name: '打开' });
    if (open) {
      expect((open as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(open);
    }
    expect(appStoreApi.open).not.toHaveBeenCalled();
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    vi.mocked(appStoreApi.installations).mockResolvedValue([prepared]);
    await view.client.invalidateQueries({ queryKey: ['app-store'] });
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '打开' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
  }
);

it('offers native application usage without adding installation or configuration controls', async () => {
  const builtin = { ...builtinEntry('agenda', '日程'), installAvailable: true };
  const prepared = { ...installation, itemId: builtin.item.id };
  vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
  vi.mocked(appStoreApi.installations).mockResolvedValue([prepared]);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation: prepared,
    operation: { phase: 'succeeded' },
    effective: null
  } as never);
  mount(`/market?category=builtin-app&item=${builtin.item.id}&tab=installations`);
  await screen.findByRole('region', { name: '使用记录' });
  await waitFor(() =>
    expect(appStoreApi.usage).toHaveBeenCalledWith(prepared.id, expect.any(AbortSignal), undefined)
  );
  expect(screen.queryByRole('button', { name: '安装' })).toBeNull();
  expect(screen.queryByRole('button', { name: '卸载' })).toBeNull();
  expect(screen.queryByRole('region', { name: '安装配置' })).toBeNull();
});

it.each([0, 2])(
  'does not choose a native usage ledger from %s matching instances',
  async (count) => {
    const builtin = builtinEntry('agenda', '日程');
    vi.mocked(appStoreApi.detail).mockResolvedValue(builtin);
    vi.mocked(appStoreApi.installations).mockResolvedValue(
      Array.from({ length: count }, (_, index) => ({
        ...installation,
        id: `01933333-3333-7333-8333-33333333333${index}`,
        itemId: builtin.item.id
      }))
    );
    mount(`/market?category=builtin-app&item=${builtin.item.id}&tab=installations`);
    await screen.findByText('使用记录暂不可用');
    expect(appStoreApi.usage).not.toHaveBeenCalled();
    expect(screen.queryByText('暂无使用记录')).toBeNull();
  }
);

it('displays deduplicated composition tags without turning them into controls', async () => {
  vi.mocked(appStoreApi.browse).mockResolvedValue([
    { ...item, compositionTypes: ['agent', 'skill', 'agent'] }
  ]);
  mount('/market?category=external-app');
  const row = await screen.findByRole('link', { name: /飞书/ });
  expect(row.closest('article')?.querySelector('.app-store-composition-tags')?.textContent).toBe(
    '智能体技能'
  );
  expect(screen.queryByRole('tab', { name: '智能体' })).toBeNull();
  expect(screen.queryByRole('button', { name: '组成' })).toBeNull();
});

it('keeps failed installations visible in the installed destination without a status filter', async () => {
  vi.mocked(appStoreApi.installations).mockResolvedValue([
    { ...installation, realizationState: 'failed' }
  ]);
  mount('/market?section=installed&category=all');
  expect(await screen.findByRole('link', { name: /飞书/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: '我的应用' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('tab', { name: '内置应用' })).toBeNull();
});

it('retains a search when navigating to installed applications and clears detail state', async () => {
  mount('/market?category=external-app&search=飞书');
  const destination = new URL(
    screen.getByRole('link', { name: '我的应用' }).getAttribute('href')!,
    'https://example.test'
  );
  expect(destination.searchParams.get('search')).toBe('飞书');
  expect(destination.searchParams.get('section')).toBe('installed');
  expect(destination.searchParams.get('status')).toBeNull();
});

it('shows pinned composition references without treating source declarations as authorization', async () => {
  vi.mocked(appStoreApi.detail).mockResolvedValue({
    ...item,
    version: {
      ...item.version,
      manifest: {
        ...item.version.manifest,
        schemaVersion: 2,
        composition: {
          type: 'app-composition-v1',
          provides: [
            {
              key: 'review',
              kind: 'skill',
              locator: { kind: 'artifact-path', path: 'skills/review/SKILL.md' }
            }
          ],
          contains: [{ key: 'bundled', itemId: 'dependency-app', versionId: 'pinned-version' }],
          requires: [],
          uses: [{ key: 'documents', kind: 'resource', capabilityKey: 'documents.read' }],
          entrypoints: [{ key: 'review', componentKey: 'review', action: 'use-in-session' }]
        }
      }
    }
  } as AppStoreDetail);
  mount('/market?category=external-app&item=store-item&tab=composition');
  expect(await screen.findByText('skills/review/SKILL.md')).toBeTruthy();
  expect(screen.getByText('pinned-version')).toBeTruthy();
  expect(screen.getByText('documents.read')).toBeTruthy();
  expect(screen.getByText('以下声明不自动安装应用，也不授予账号或资源访问权限。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
  expect(appStoreApi.commit).not.toHaveBeenCalled();
});
