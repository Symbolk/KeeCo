import { selectOption } from '../test/selectOption';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginMarketApi } from '../api/pluginMarket';
import type { PluginDisplayDocument } from './display';
import { EnterpriseCatalogSurface } from './EnterpriseCatalogSurface';

vi.mock('antd', async (importOriginal) => ({
  ...(await importOriginal<typeof import('antd')>()),
  Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null
}));

const digest = 'sha256:e7225892a1da5920c26137fc9214638515321d7aa72478644c692183a3a7b8aa';
function document(name: string, community = false, packageKey = name): PluginDisplayDocument {
  return {
    schemaVersion: 'tlaic.plugin.display/v1',
    product: {
      sourceNamespace: 'community',
      packageKey,
      name,
      summary: '插件说明',
      publisher: 'publisher',
      publisherOrigin: 'third-party',
      distributionSource: community ? 'community' : 'enterprise',
      delivery: 'remote',
      sceneTags: [],
      contracts: ['harness.tool.v1']
    },
    release: {
      sourceNamespace: 'community',
      releaseId: `${packageKey}@1.0.0`,
      releaseDigest: digest,
      version: '1.0.0',
      protocol: 'mcp',
      delivery: 'remote',
      compatibility: {},
      permissionSummary: [],
      publishedAt: '2026-09-16T00:00:00Z',
      catalogOnly: false
    },
    context: { kind: 'public', installation: 'installed' },
    actions: community ? [{ code: 'import', executable: true, blockers: [] }] : []
  };
}
function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.spyOn(pluginMarketApi, 'listEnterpriseCatalog').mockResolvedValue({
    items: [],
    nextCursor: ''
  });
  vi.spyOn(pluginMarketApi, 'searchCommunity').mockResolvedValue({
    items: [],
    sourceStatus: 'unconfigured'
  });
  vi.spyOn(pluginMarketApi, 'findEnterpriseCatalogEntry').mockResolvedValue({ found: false });
  vi.spyOn(pluginMarketApi, 'listPluginSources').mockResolvedValue({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('enterprise and community catalog boundaries', () => {
  it('opens the complete shared detail inside the management catalog', async () => {
    const plugin = document('社区检索');
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({ items: [plugin] });
    vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry).mockResolvedValue({
      found: true,
      document: plugin,
      documentationFiles: [
        {
          path: 'README.md',
          title: '使用说明',
          digest,
          content: '# 配置检索源\n\n选择会话使用的资料范围。'
        }
      ]
    });
    const { container } = render(
      <EnterpriseCatalogSurface tenantId="tenant-a" mode="browse" canManage />,
      { wrapper: wrapper() }
    );
    fireEvent.click(await screen.findByRole('button', { name: '社区检索 企业' }));
    expect(await screen.findByRole('heading', { name: '配置检索源' })).toBeTruthy();
    expect(container.querySelector('.plugin-detail-document')).toBeTruthy();
    expect(screen.getByRole('region', { name: '能力与权限' })).toBeTruthy();
    expect(screen.getByLabelText('资源信息').textContent).toContain('publisher');
    expect(screen.queryByRole('region', { name: '上传企业插件' })).toBeNull();
    expect(pluginMarketApi.searchCommunity).not.toHaveBeenCalled();
  });

  it('keeps source management separate from the browsing list', async () => {
    render(<EnterpriseCatalogSurface tenantId="tenant-a" mode="sources" />, { wrapper: wrapper() });
    expect(await screen.findByRole('region', { name: '搜索社区' })).toBeTruthy();
    expect(screen.queryByRole('searchbox', { name: '搜索插件' })).toBeNull();
    expect(pluginMarketApi.listEnterpriseCatalog).not.toHaveBeenCalled();
  });

  it('keeps the consumer catalog free of upload and community governance forms', async () => {
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({
      items: [document('Office')],
      nextCursor: ''
    });
    render(<EnterpriseCatalogSurface tenantId="tenant-a" canManage mode="browse" />, {
      wrapper: wrapper()
    });
    await screen.findByText('Office', { selector: '.catalog-item__title' });
    expect(screen.queryByRole('region', { name: '上传企业插件' })).toBeNull();
    expect(screen.queryByRole('region', { name: '搜索社区' })).toBeNull();
    expect(screen.queryByRole('region', { name: '社区交接' })).toBeNull();
    expect(pluginMarketApi.searchCommunity).not.toHaveBeenCalled();
    expect(pluginMarketApi.listPluginSources).not.toHaveBeenCalled();
  });

  it('filters and sorts the same catalog records in list and grid views', async () => {
    const bundled = document('Zulu');
    bundled.product.distributionSource = 'bundled';
    const enterprise = document('Alpha');
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({
      items: [bundled, enterprise],
      nextCursor: ''
    });
    const { container } = render(<EnterpriseCatalogSurface tenantId="tenant-a" />, {
      wrapper: wrapper()
    });
    await screen.findByText('Zulu', { selector: '.catalog-item__title' });
    await selectOption(screen.getByRole('combobox', { name: '插件目录排序' }), '名称排序');
    expect(
      [...container.querySelectorAll('.lk-list .catalog-item__title')].map(
        (item) => item.textContent
      )
    ).toEqual(['Alpha', 'Zulu']);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索插件' }), {
      target: { value: 'Zulu' }
    });
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索插件' }), {
      target: { value: '' }
    });
    fireEvent.click(screen.getByRole('option', { name: '官方' }));
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(container.querySelector('.lk-list[data-layout="grid"]')).toBeTruthy();
  });

  it('uses exact source and package identity for an imported community item', async () => {
    const community = document('Partner current', true, 'same-key');
    community.product.sourceNamespace = 'partner';
    community.release!.sourceNamespace = 'partner';
    community.release!.releaseDigest = 'sha256:' + 'b'.repeat(64);
    community.release!.version = '2.0.0';
    const local = document('Partner approved', false, 'same-key');
    local.product.sourceNamespace = 'partner';
    local.release!.sourceNamespace = 'partner';
    vi.mocked(pluginMarketApi.searchCommunity).mockResolvedValue({
      items: [community],
      sourceStatus: 'ok'
    });
    vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry).mockResolvedValue({
      found: true,
      document: local
    });
    const onOpen = vi.fn();
    render(<EnterpriseCatalogSurface tenantId="tenant-a" onOpen={onOpen} />, {
      wrapper: wrapper()
    });
    fireEvent.click(await screen.findByText('Partner current'));
    await screen.findByText(/企业目录已有版本 1.0.0/);
    expect(screen.getByText(/如需更新/)).toBeTruthy();
    expect(vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry)).toHaveBeenCalledWith(
      'partner',
      'same-key',
      expect.any(AbortSignal)
    );
    expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '查看企业条目' }));
    expect(onOpen).toHaveBeenCalledWith(local);
  });

  it('shows results from available sources and names unavailable sources', async () => {
    vi.mocked(pluginMarketApi.searchCommunity).mockResolvedValue({
      items: [document('Community copy', true)],
      sourceStatus: 'partial',
      sources: ['community', 'partner'],
      sourceResults: [
        { sourceId: 'community', status: 'ok' },
        { sourceId: 'partner', status: 'unavailable' }
      ]
    });
    render(<EnterpriseCatalogSurface tenantId="tenant-a" />, { wrapper: wrapper() });
    await screen.findByText('Community copy', { selector: '.catalog-item__title' });
    expect(screen.getByRole('status').textContent).toContain('partner');
    expect(vi.mocked(pluginMarketApi.searchCommunity).mock.calls[0]?.[3]).toBe('all');
  });

  it('lets a market manager enable a registered tenant source with its current revision', async () => {
    let enabled = false;
    vi.mocked(pluginMarketApi.listPluginSources).mockImplementation(async () => ({
      items: [{ sourceId: 'partner', enabled, revision: enabled ? 1 : 0 }]
    }));
    vi.spyOn(pluginMarketApi, 'putPluginSourcePolicy').mockImplementation(async (request) => {
      enabled = request.enabled;
      return { sourceId: request.sourceId, enabled, revision: 1 };
    });
    render(<EnterpriseCatalogSurface tenantId="tenant-a" canManage />, { wrapper: wrapper() });
    await screen.findByText('未开放');
    fireEvent.click(screen.getByRole('button', { name: '开放来源' }));
    await screen.findByText('已开放');
    expect(vi.mocked(pluginMarketApi.putPluginSourcePolicy)).toHaveBeenCalledWith({
      sourceId: 'partner',
      enabled: true,
      expectedRevision: 0
    });
  });

  it('queries the selected configured source without reusing another source page', async () => {
    vi.mocked(pluginMarketApi.searchCommunity).mockImplementation(
      async (_query, _signal, _cursor, sourceId) => ({
        items: [document(sourceId === 'partner' ? 'Partner copy' : 'Community copy', true)],
        sourceStatus: 'ok',
        sources: ['community', 'partner']
      })
    );
    render(<EnterpriseCatalogSurface tenantId="tenant-a" />, { wrapper: wrapper() });
    await screen.findByText('Community copy', { selector: '.catalog-item__title' });
    await selectOption(screen.getByRole('combobox', { name: '插件来源' }), 'partner');
    await screen.findByText('Partner copy', { selector: '.catalog-item__title' });
    expect(screen.queryByText('Community copy')).toBeNull();
    expect(vi.mocked(pluginMarketApi.searchCommunity).mock.calls.at(-1)?.[3]).toBe('partner');
  });

  it('appends cursor pages and resets local selection and query when changing tenant', async () => {
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockImplementation(
      async ({ cursor } = {}) => ({
        items: [document(cursor ? '第二页插件' : '第一页插件')],
        nextCursor: cursor ? '' : 'next-page'
      })
    );
    const { rerender } = render(<EnterpriseCatalogSurface tenantId="tenant-a" />, {
      wrapper: wrapper()
    });
    await screen.findByText('第一页插件', { selector: '.catalog-item__title' });
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    await screen.findByText('第二页插件', { selector: '.catalog-item__title' });
    expect(screen.getByText('第一页插件', { selector: '.catalog-item__title' })).toBeTruthy();
    expect(
      vi
        .mocked(pluginMarketApi.listEnterpriseCatalog)
        .mock.calls.some(([query]) => query?.cursor === 'next-page')
    ).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('搜索社区插件'), {
      target: { value: '旧租户关键词' }
    });
    rerender(<EnterpriseCatalogSurface tenantId="tenant-b" />);
    expect((screen.getByPlaceholderText('搜索社区插件') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(screen.queryByText('第二页插件')).toBeNull());
  });

  it('imports the selected immutable release only after the explicit action', async () => {
    const fixture = document('Community interop fixture', true, 'community.dsh-memory');
    fixture.product.publisher = 'haitang1';
    fixture.product.summary = 'Signed Community fixture';
    vi.mocked(pluginMarketApi.searchCommunity).mockResolvedValue({
      items: [fixture],
      sourceStatus: 'ok'
    });
    let inCatalog = false;
    vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockImplementation(async () => ({
      items: inCatalog
        ? [
            {
              ...fixture,
              product: { ...fixture.product, distributionSource: 'enterprise' },
              actions: []
            }
          ]
        : [],
      nextCursor: ''
    }));
    vi.mocked(pluginMarketApi.findEnterpriseCatalogEntry).mockImplementation(async () => ({
      found: inCatalog,
      document: inCatalog
        ? {
            ...fixture,
            product: { ...fixture.product, distributionSource: 'enterprise' },
            actions: []
          }
        : undefined
    }));
    const imported = vi.spyOn(pluginMarketApi, 'importRelease').mockImplementation(async () => {
      inCatalog = true;
      return { requestId: 'request-1', releaseDigest: digest, decision: 'approved' };
    });
    render(<EnterpriseCatalogSurface tenantId="tenant-a" />, { wrapper: wrapper() });
    fireEvent.click(await screen.findByText('Community interop fixture'));
    expect(screen.getAllByText(/haitang1/).length).toBeGreaterThan(0);
    expect(imported).not.toHaveBeenCalled();
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
    fireEvent.click(screen.getByRole('button', { name: '引入目录' }));
    await screen.findByText(/已引入企业目录，可从企业插件详情/);
    expect(imported).toHaveBeenCalledWith(
      {
        sourceId: 'community',
        releaseId: 'community.dsh-memory@1.0.0',
        expectedDigest: digest,
        admit: true
      },
      expect.any(String),
      expect.any(AbortSignal)
    );
    expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(imported).toHaveBeenCalledTimes(1);
    cleanup();
    render(<EnterpriseCatalogSurface tenantId="tenant-a" />, { wrapper: wrapper() });
    await screen.findByRole('button', { name: /Community interop fixture 企业/ });
    fireEvent.click(screen.getByRole('button', { name: /Community interop fixture 社区/ }));
    expect(await screen.findByText('已引入企业目录。')).toBeTruthy();
    expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(imported).toHaveBeenCalledTimes(1);
  });

  it('cancels a download and reuses its idempotency key when retrying', async () => {
    vi.mocked(pluginMarketApi.searchCommunity).mockResolvedValue({
      items: [document('可下载插件', true)],
      sourceStatus: 'ok'
    });
    const imported = vi.spyOn(pluginMarketApi, 'importRelease').mockImplementation(
      (_request, _key, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        })
    );
    const { rerender } = render(<EnterpriseCatalogSurface tenantId="tenant-a" />, {
      wrapper: wrapper()
    });
    fireEvent.click(await screen.findByText('可下载插件', { selector: '.catalog-item__title' }));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
    fireEvent.click(screen.getByRole('button', { name: '引入目录' }));
    await screen.findByText(/正在下载并校验社区签名包/);
    fireEvent.click(screen.getByRole('button', { name: '取消请求' }));
    await waitFor(() => expect(imported.mock.calls[0][2]?.aborted).toBe(true));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '引入目录' }) as HTMLButtonElement).disabled).toBe(
        false
      )
    );
    fireEvent.click(screen.getByRole('button', { name: '引入目录' }));
    await waitFor(() => expect(imported).toHaveBeenCalledTimes(2));
    expect(imported.mock.calls[1][1]).toBe(imported.mock.calls[0][1]);
    expect(imported.mock.calls[1][2]?.aborted).toBe(false);
    rerender(<EnterpriseCatalogSurface tenantId="tenant-b" />);
    expect(imported.mock.calls[1][2]?.aborted).toBe(true);
  });

  it('never imports a handoff from an unconfigured source', async () => {
    const resolve = vi.spyOn(pluginMarketApi, 'resolveHubIntent').mockResolvedValue({
      sourceId: 'unknown',
      releaseId: 'p@1.0.0',
      expectedDigest: digest,
      sourceStatus: 'unconfigured'
    });
    const imported = vi.spyOn(pluginMarketApi, 'importRelease');
    render(<EnterpriseCatalogSurface tenantId="tenant-a" />, { wrapper: wrapper() });
    fireEvent.change(screen.getByPlaceholderText('粘贴社区交接链接'), {
      target: {
        value: `https://hub.example/market/plugins?sourceId=unknown&releaseId=p%401.0.0&digest=${digest}`
      }
    });
    fireEvent.click(screen.getByRole('button', { name: '核对发行' }));
    await screen.findByText(/来源未配置或发行不可用/);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByRole('button', { name: '引入企业市场' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(imported).not.toHaveBeenCalled();
  });
});

it('filters installed plugins without hiding failed installations that need recovery', async () => {
  const installed = document('日历');
  installed.context.installation = 'installed_disabled';
  const failed = document('待恢复');
  failed.context.installation = 'failed';
  const available = document('待安装');
  available.context.installation = 'not-installed';
  vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockResolvedValue({
    items: [installed, failed, available],
    nextCursor: ''
  });
  render(<EnterpriseCatalogSurface mode="browse" tenantId="tenant" />, { wrapper: wrapper() });
  await screen.findByText('日历');
  expect(screen.getByRole('tab', { name: '已安装' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText('日历')).toBeTruthy();
  expect(screen.getByText('待恢复')).toBeTruthy();
  expect(screen.queryByText('待安装')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '浏览' }));
  expect(screen.getByText('待安装')).toBeTruthy();
});

it('reads later catalog pages before reporting no installed plugins', async () => {
  const available = document('尚未安装');
  available.context.installation = 'not-installed';
  const installed = document('第二页插件');
  vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockImplementation(async (query) =>
    query?.cursor
      ? { items: [installed], nextCursor: '' }
      : { items: [available], nextCursor: 'page-2' }
  );
  render(<EnterpriseCatalogSurface mode="browse" tenantId="tenant" />, { wrapper: wrapper() });
  expect(await screen.findByText('第二页插件')).toBeTruthy();
  expect(screen.queryByText('暂无匹配的已安装插件')).toBeNull();
  expect(screen.queryByText('尚未安装')).toBeNull();
  expect(pluginMarketApi.listEnterpriseCatalog).toHaveBeenCalledTimes(2);
});

it('keeps loaded installed rows when a later page fails and retries that cursor', async () => {
  let fail = true;
  vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockImplementation(async (query) => {
    if (!query?.cursor) return { items: [document('第一页插件')], nextCursor: 'page-2' };
    if (fail) throw new Error('catalog continuation unavailable');
    return { items: [document('第二页插件')], nextCursor: '' };
  });
  render(<EnterpriseCatalogSurface mode="browse" tenantId="tenant" />, { wrapper: wrapper() });
  await screen.findByText('部分插件尚未读取');
  expect(screen.getByText('第一页插件')).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('第二页插件')).toBeTruthy();
  expect(screen.queryByText('部分插件尚未读取')).toBeNull();
});

it('does not replace failed installation authority with an offers-only catalog', async () => {
  vi.mocked(pluginMarketApi.listEnterpriseCatalog).mockRejectedValue(new Error('unavailable'));
  const offers = vi.spyOn(pluginMarketApi, 'listOffers');
  render(<EnterpriseCatalogSurface mode="browse" tenantId="tenant" />, { wrapper: wrapper() });
  expect(await screen.findByText('目录加载失败')).toBeTruthy();
  expect(screen.queryByText('暂无匹配的已安装插件')).toBeNull();
  expect(offers).not.toHaveBeenCalled();
});

it('does not describe an empty personal installation list as an enterprise publication failure', async () => {
  render(<EnterpriseCatalogSurface mode="browse" tenantId="tenant" />, { wrapper: wrapper() });
  expect(await screen.findByText('暂无匹配的已安装插件')).toBeTruthy();
  expect(screen.queryByText('企业目录还没有上架产品。')).toBeNull();
});
