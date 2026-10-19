import { selectOption, selectedOption } from '../../shared/test/selectOption';
import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CoreModulePage from './CoreModulePage';
import MaasPage, { modelDocumentationHref } from './MaasPage';
import {
  installModelReferenceCatalog,
  MODEL_REFERENCE_CATALOG,
  type ModelReferenceCatalog
} from '../../shared/modelReferences';

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: 'authenticated',
      user: { name: 'Tester' }
    }),
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

const sharedMock = vi.hoisted(() => ({
  useAgentCatalog: vi.fn(),
  useCreateGatewayAPIKey: vi.fn(),
  useDeleteGatewayAPIKey: vi.fn(),
  useCreateSelfMaasModel: vi.fn(),
  useCreateSelfMaasProvider: vi.fn(),
  useDeleteSelfMaasModel: vi.fn(),
  useDeleteSelfMaasProvider: vi.fn(),
  useGatewayAPIKeys: vi.fn(),
  useLaunchAgent: vi.fn(),
  useRevokeGatewayAPIKey: vi.fn(),
  useSelfMaasModels: vi.fn(),
  useSelfMaasModelSpecs: vi.fn(),
  useSelfMaasProviders: vi.fn(),
  useSelfProtocolRouteGraph: vi.fn(),
  useSelfModels: vi.fn(),
  useAccountQuotas: vi.fn(),
  useSelfUsage: vi.fn(),
  useUpdateSelfMaasModel: vi.fn(),
  useUpdateSelfMaasProvider: vi.fn()
}));

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useAgentCatalog: sharedMock.useAgentCatalog,
    useCreateGatewayAPIKey: sharedMock.useCreateGatewayAPIKey,
    useDeleteGatewayAPIKey: sharedMock.useDeleteGatewayAPIKey,
    useCreateSelfMaasModel: sharedMock.useCreateSelfMaasModel,
    useCreateSelfMaasProvider: sharedMock.useCreateSelfMaasProvider,
    useDeleteSelfMaasModel: sharedMock.useDeleteSelfMaasModel,
    useDeleteSelfMaasProvider: sharedMock.useDeleteSelfMaasProvider,
    useGatewayAPIKeys: sharedMock.useGatewayAPIKeys,
    useLaunchAgent: sharedMock.useLaunchAgent,
    useRevokeGatewayAPIKey: sharedMock.useRevokeGatewayAPIKey,
    useSelfMaasModels: sharedMock.useSelfMaasModels,
    useSelfMaasModelSpecs: sharedMock.useSelfMaasModelSpecs,
    useSelfMaasProviders: sharedMock.useSelfMaasProviders,
    useSelfProtocolRouteGraph: sharedMock.useSelfProtocolRouteGraph,
    useSelfModels: sharedMock.useSelfModels,
    useAccountQuotas: sharedMock.useAccountQuotas,
    useSelfUsage: sharedMock.useSelfUsage,
    useUpdateSelfMaasModel: sharedMock.useUpdateSelfMaasModel,
    useUpdateSelfMaasProvider: sharedMock.useUpdateSelfMaasProvider
  };
});

async function findModalDialog(title: string): Promise<HTMLElement> {
  const titleNode = await screen.findByText(title, { selector: '.ant-modal-title' });
  const dialog = titleNode.closest<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error(`dialog not found for title: ${title}`);
  return dialog;
}

describe('CoreModulePage feedback cards', () => {
  const createGatewayAPIKey = vi.fn();
  const deleteGatewayAPIKey = vi.fn();
  const createSelfMaasProvider = vi.fn();
  const updateSelfMaasProvider = vi.fn();
  const deleteSelfMaasProvider = vi.fn();
  const createSelfMaasModel = vi.fn();
  const updateSelfMaasModel = vi.fn();
  const deleteSelfMaasModel = vi.fn();
  const writeText = vi.fn();
  let previousReferenceCatalog: ModelReferenceCatalog;

  beforeEach(() => {
    // The app bootstrap installs this remote catalog; this isolated page has no bootstrap.
    previousReferenceCatalog = MODEL_REFERENCE_CATALOG;
    installModelReferenceCatalog(modelReferenceCatalogFixture());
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
    let animationTimestamp = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => {
        animationTimestamp += 1_000;
        callback(animationTimestamp);
      }, 0)
    );
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle));
    const emptyStyle = document.createElement('div').style;
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      (element) => (element as HTMLElement).style ?? emptyStyle
    );
    vi.stubGlobal('prompt', vi.fn());
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn()
    });

    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    });

    createGatewayAPIKey.mockResolvedValue(
      gatewayAPIKeyFixture({
        id: 'key-created',
        name: 'Created MaaS Key',
        token: 'sk-created-key'
      })
    );
    deleteGatewayAPIKey.mockResolvedValue(gatewayAPIKeyFixture({ id: 'key-secondary' }));
    createSelfMaasProvider.mockResolvedValue(selfProviderFixture());
    updateSelfMaasProvider.mockResolvedValue(selfProviderFixture());
    deleteSelfMaasProvider.mockResolvedValue({ id: 'self-provider-1', status: 'deleted' });
    createSelfMaasModel.mockResolvedValue(selfModelFixture());
    updateSelfMaasModel.mockResolvedValue(selfModelFixture());
    deleteSelfMaasModel.mockResolvedValue({ id: 'self-model-1', status: 'deleted' });
    writeText.mockResolvedValue(undefined);
    sharedMock.useCreateGatewayAPIKey.mockReturnValue({
      mutateAsync: createGatewayAPIKey,
      isPending: false
    });
    sharedMock.useGatewayAPIKeys.mockReturnValue({
      data: [
        gatewayAPIKeyFixture({
          id: 'key-primary',
          name: 'Primary Key',
          tokenPreview: 'sk-...1111'
        }),
        gatewayAPIKeyFixture({
          id: 'key-secondary',
          name: 'Secondary Key',
          tokenPreview: 'sk-...2222'
        }),
        gatewayAPIKeyFixture({
          id: 'coding-key',
          name: 'Codex Local',
          purpose: 'coding_agent',
          appKind: 'coding_agent',
          tokenPreview: 'sk-...code',
          token: 'sk-coding-key'
        })
      ],
      isLoading: false,
      error: null
    });
    sharedMock.useAgentCatalog.mockReturnValue({
      data: [
        {
          id: 'ta-base',
          tenantAgentId: 'ta-base',
          key: 'base_agent',
          name: 'BaseAgent',
          tenantStatus: 'enabled',
          status: 'enabled'
        }
      ],
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({ data: [] })
    });
    sharedMock.useLaunchAgent.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        routePath: '/agent',
        context: { id: 'ta-base' }
      }),
      isPending: false
    });
    sharedMock.useDeleteGatewayAPIKey.mockReturnValue({
      mutateAsync: deleteGatewayAPIKey,
      isPending: false
    });
    sharedMock.useRevokeGatewayAPIKey.mockReturnValue({
      mutateAsync: deleteGatewayAPIKey,
      isPending: false
    });
    sharedMock.useSelfMaasProviders.mockReturnValue({
      data: [],
      isLoading: false,
      error: null
    });
    sharedMock.useCreateSelfMaasProvider.mockReturnValue({
      mutateAsync: createSelfMaasProvider,
      isPending: false
    });
    sharedMock.useUpdateSelfMaasProvider.mockReturnValue({
      mutateAsync: updateSelfMaasProvider,
      isPending: false
    });
    sharedMock.useDeleteSelfMaasProvider.mockReturnValue({
      mutateAsync: deleteSelfMaasProvider,
      isPending: false
    });
    sharedMock.useSelfMaasModels.mockReturnValue({
      data: [],
      isLoading: false,
      error: null
    });
    sharedMock.useSelfMaasModelSpecs.mockReturnValue({
      data: [],
      isLoading: false,
      error: null
    });
    sharedMock.useSelfProtocolRouteGraph.mockReturnValue({
      data: protocolRouteGraphFixture(),
      isLoading: false,
      error: null
    });
    sharedMock.useCreateSelfMaasModel.mockReturnValue({
      mutateAsync: createSelfMaasModel,
      isPending: false
    });
    sharedMock.useUpdateSelfMaasModel.mockReturnValue({
      mutateAsync: updateSelfMaasModel,
      isPending: false
    });
    sharedMock.useDeleteSelfMaasModel.mockReturnValue({
      mutateAsync: deleteSelfMaasModel,
      isPending: false
    });
    sharedMock.useSelfModels.mockReturnValue({
      data: [],
      isLoading: false
    });
    sharedMock.useSelfUsage.mockReturnValue({
      data: undefined,
      isLoading: false
    });
    sharedMock.useAccountQuotas.mockReturnValue({
      data: undefined,
      isLoading: false
    });
  });

  afterEach(() => {
    cleanup();
    installModelReferenceCatalog(previousReferenceCatalog);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('replaces plugin plugin entrance with a plugin feedback card', () => {
    renderCoreModulePage('/plugins');

    expect(screen.queryByText('旧插件入口')).toBeNull();
    expect(screen.getByText('需要新的插件?')).toBeTruthy();
  });

  it('keeps MaaS focused on model discovery and moves personal setup to profile', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    renderMaasPage('/maas');

    expect(screen.queryByRole('button', { name: '新建模型' })).toBeNull();
    expect(screen.queryByRole('button', { name: /新建个人供应商/ })).toBeNull();
    expect(screen.queryByText('API Keys')).toBeNull();
    expect(screen.queryByRole('region', { name: '我创建的' })).toBeNull();
    expect(screen.queryByRole('button', { name: '查看 API' })).toBeNull();
    expect(screen.queryByLabelText('更多操作')).toBeNull();

    cleanup();
    renderMaasPage('/profile/model-access', undefined, 'personal');
    fireEvent.click(screen.getByRole('button', { name: '新建模型' }));
    expect(await findModalDialog('新建个人模型')).toBeTruthy();

    cleanup();
    renderMaasPage('/profile/model-access', undefined, 'personal');
    fireEvent.click(screen.getAllByRole('button', { name: /新建个人供应商/ })[0]);
    expect(await findModalDialog('新建个人供应商')).toBeTruthy();

    expect(screen.queryByLabelText('BaseAgent 测试')).toBeNull();
    expect(screen.queryByLabelText('BaseAgent 对话测试')).toBeNull();
  }, 15_000);

  it('filters discover models by search and author tags', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage('/maas');

    expect(screen.queryByRole('heading', { name: '发现更多' })).toBeNull();
    expect(screen.getByLabelText('模型作者')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '接入资源' })).toBeNull();
    expect(screen.queryByRole('region', { name: '我创建的' })).toBeNull();

    const search = screen.getByPlaceholderText('搜索模型') as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'not-found' } });
    expect(container.querySelectorAll('.maas-model-card')).toHaveLength(0);

    fireEvent.change(search, { target: { value: '' } });
    expect(container.querySelectorAll('.maas-model-card').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('option', { name: 'OpenAI' }));
    expect(container.querySelectorAll('.maas-model-card')).toHaveLength(0);

    fireEvent.click(screen.getByRole('option', { name: '全部' }));
    expect(container.querySelectorAll('.maas-model-card').length).toBeGreaterThan(0);
  });

  it('embeds the MaaS catalog with the shared search and author filters', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage('/market/models', undefined, 'catalog', true);

    expect(screen.getByRole('searchbox', { name: '搜索模型' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索模型')).toBeTruthy();
    expect(screen.getByLabelText('模型作者')).toBeTruthy();
    expect(container.querySelectorAll('.maas-model-card')).toHaveLength(1);
    expect(container.querySelector('.maas-model-grid')?.getAttribute('data-layout')).toBe('list');
    await selectOption(screen.getByRole('combobox', { name: '模型目录排序' }), '上下文长度');
    expect(selectedOption(screen.getByRole('combobox', { name: '模型目录排序' }))).toBe(
      '上下文长度'
    );
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(container.querySelector('.maas-model-grid')?.getAttribute('data-layout')).toBe('grid');
    expect(container.querySelector('.maas-page-embedded')).toBeTruthy();
    expect(
      container
        .querySelector('.maas-page-embedded')
        ?.classList.contains('app-page-container-scrollable')
    ).toBe(false);
  });

  it('opens model details from a catalog row in the app', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const locations: string[] = [];
    renderMaasPage('/market/models', locations, 'catalog', true);
    fireEvent.click(screen.getByRole('link', { name: '查看Qwen Plus' }));
    expect(locations.at(-1)).toBe('/market/models/detail?id=tenant%3Adashscope%3Aqwen-plus');
  });

  it('shows model capabilities, prices and limits in the shared detail layout', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    renderMaasPage('/market/models/detail?id=tenant%3Adashscope%3Aqwen-plus', undefined, 'detail');
    expect(screen.getByRole('heading', { name: 'Qwen Plus' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '返回模型目录' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '价格与限制' }));
    expect(screen.getByText('输入价格')).toBeTruthy();
    expect(screen.getByText('每分钟请求')).toBeTruthy();
  });

  it('uses infinite catalog loading without pagination and exposes back-to-top', async () => {
    const observerCallbacks: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class IntersectionObserverMock {
        readonly root: Element | Document | null = null;
        readonly rootMargin = '';
        readonly thresholds: readonly number[] = [];
        constructor(callback: IntersectionObserverCallback) {
          observerCallbacks.push(callback);
        }
        observe() {
          // Immediately notify as intersecting so catalogs taller than the
          // viewport still load the next chunk in jsdom.
          const callback = observerCallbacks.at(-1);
          queueMicrotask(() =>
            callback?.(
              [
                {
                  isIntersecting: true,
                  intersectionRatio: 1,
                  boundingClientRect: {} as DOMRectReadOnly,
                  intersectionRect: {} as DOMRectReadOnly,
                  rootBounds: null,
                  target: document.createElement('div'),
                  time: 0
                }
              ],
              this as unknown as IntersectionObserver
            )
          );
        }
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      }
    );

    sharedMock.useSelfModels.mockReturnValue({
      data: Array.from({ length: 15 }, (_, index) =>
        authorizedModelFixture({
          modelCatalogId: `catalog-model-${index}`,
          modelId: `model-${index}`,
          upstreamModelId: `model-${index}`,
          upstreamModelName: `Model ${index}`,
          baseModelName: `Model ${index}`,
          displayName: `Model ${index}`
        })
      ),
      isLoading: false
    });
    const { container } = renderMaasPage('/maas');

    expect(document.querySelector('.ant-pagination')).toBeNull();
    expect(screen.getByRole('button', { name: '回到顶部' })).toBeTruthy();

    await waitFor(() => expect(container.querySelectorAll('.maas-model-card')).toHaveLength(15));
    expect(container.querySelector('.maas-load-more-sentinel')).toBeNull();
    expect(screen.getByText('没有更多了')).toBeTruthy();
  });

  it('renders provider logos on catalog cards without a page-local side rail', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage('/maas');

    expect(
      container.querySelector('.maas-page')?.classList.contains('app-page-container-scrollable')
    ).toBe(true);
    expect(container.querySelector('.maas-model-card .maas-catalog-logo')).toBeTruthy();
    expect(screen.queryByLabelText('MaaS 页面菜单')).toBeNull();
    expect(container.querySelectorAll('.maas-rail-logo-img')).toHaveLength(0);
  });

  it('keeps catalog rows focused on context and price', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage('/maas');
    const card = container.querySelector('.maas-model-card');
    expect(card?.querySelector('.maas-catalog-logo')).toBeTruthy();
    expect(card?.textContent).toContain('输入 ￥10.00/1M');
    expect(card?.textContent).toContain('输出 ￥20.00/1M');
    expect(card?.textContent).toContain('128K 上下文');
    expect(card?.querySelectorAll('button')).toHaveLength(0);
  });

  it('keeps model ID copy and documentation in the detail view', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage(
      '/market/models/detail?id=tenant%3Adashscope%3Aqwen-plus',
      undefined,
      'detail'
    );
    expect(container.querySelector('.ant-typography-copy')).toBeTruthy();
    expect(screen.getByText('qwen-plus')).toBeTruthy();
    expect(screen.getByRole('link', { name: '模型文档' })).toBeTruthy();
    expect(modelDocumentationHref(authorizedModelFixture())).toBe(
      '/docs/app/models?model=catalog-qwen-plus'
    );
  });

  it('does not duplicate API key management in MaaS or personal model access', () => {
    renderMaasPage('/maas');
    expect(screen.queryByText('Primary Key')).toBeNull();
    expect(screen.queryByText('API Keys')).toBeNull();

    cleanup();
    renderMaasPage('/profile/model-access', undefined, 'personal');
    expect(screen.queryByText('Primary Key')).toBeNull();
    expect(screen.queryByText('API Keys')).toBeNull();
  });

  it('creates and deletes app MaaS providers', async () => {
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getAllByRole('button', { name: /新建个人供应商/ })[0]);
    const dialog = await findModalDialog('新建个人供应商');
    fireEvent.change(screen.getByPlaceholderText('例如 我的 DeepSeek 代理'), {
      target: { value: '我的 DeepSeek 代理' }
    });
    fireEvent.change(screen.getByPlaceholderText('https://example.com/v1'), {
      target: { value: 'https://api.deepseek.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('sk-...'), {
      target: { value: 'sk-deepseek' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }));

    await waitFor(() =>
      expect(createSelfMaasProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '我的 DeepSeek 代理',
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'sk-deepseek',
          rpmLimit: null,
          tpmLimit: null
        })
      )
    );

    sharedMock.useSelfMaasProviders.mockReturnValue({
      data: [selfProviderFixture()],
      isLoading: false,
      error: null
    });
    cleanup();
    renderMaasPage('/profile/model-access', undefined, 'personal');
    fireEvent.click(screen.getByLabelText('删除个人供应商'));
    expect(await screen.findByText('该供应商删除后不可恢复。')).toBeTruthy();
    const confirmDialog = await findModalDialog('删除个人供应商');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(deleteSelfMaasProvider).toHaveBeenCalledWith('self-provider-1'));
  });

  it('prefills provider fields from common provider templates', async () => {
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getAllByRole('button', { name: /新建个人供应商/ })[0]);
    const dialog = await findModalDialog('新建个人供应商');

    await selectAntdOption('OpenAI / 百炼 / DeepSeek / 智谱', 'DeepSeek');

    expect(screen.getByDisplayValue('DeepSeek')).toBeTruthy();
    expect(screen.getByDisplayValue('https://api.deepseek.com')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('sk-...'), {
      target: { value: 'sk-template' }
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }));

    await waitFor(() =>
      expect(createSelfMaasProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'DeepSeek',
          baseUrl: 'https://api.deepseek.com',
          apiKey: 'sk-template'
        })
      )
    );
  });

  it('prefills provider connection fields from tenant providers', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getAllByRole('button', { name: /新建个人供应商/ })[0]);
    const dialog = await findModalDialog('新建个人供应商');

    await selectAntdOption('可选，选择后继承连接与限流参考', '阿里云百炼');
    expect(
      screen.getByDisplayValue('https://dashscope.aliyuncs.com/compatible-mode/v1')
    ).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('例如 我的 DeepSeek 代理'), {
      target: { value: '我的百炼代理' }
    });
    fireEvent.change(screen.getByPlaceholderText('sk-...'), {
      target: { value: 'sk-bailian' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }));

    await waitFor(() =>
      expect(createSelfMaasProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          name: '我的百炼代理',
          apiKey: 'sk-bailian'
        })
      )
    );
  });

  it('updates app MaaS providers through self-service APIs', async () => {
    sharedMock.useSelfMaasProviders.mockReturnValue({
      data: [selfProviderFixture()],
      isLoading: false,
      error: null
    });
    sharedMock.useSelfMaasModels.mockReturnValue({
      data: [selfModelFixture()],
      isLoading: false,
      error: null
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getByLabelText('编辑个人供应商'));
    const providerDialog = await findModalDialog('编辑个人供应商');
    fireEvent.change(screen.getByDisplayValue('我的 DeepSeek 代理'), {
      target: { value: '我的 DeepSeek 代理 V2' }
    });
    fireEvent.change(within(providerDialog).getByRole('spinbutton', { name: 'RPM' }), {
      target: { value: '0' }
    });
    fireEvent.change(within(providerDialog).getByRole('spinbutton', { name: 'TPM' }), {
      target: { value: '0' }
    });
    fireEvent.click(within(providerDialog).getByRole('button', { name: /保\s*存/ }));

    await waitFor(() =>
      expect(updateSelfMaasProvider).toHaveBeenCalledWith({
        id: 'self-provider-1',
        body: expect.objectContaining({
          name: '我的 DeepSeek 代理 V2',
          rpmLimit: null,
          tpmLimit: null
        })
      })
    );
  });

  it('updates app MaaS models through self-service APIs', async () => {
    sharedMock.useSelfMaasProviders.mockReturnValue({
      data: [selfProviderFixture({ id: 'dashscope', name: '阿里云百炼' })],
      isLoading: false,
      error: null
    });
    sharedMock.useSelfMaasModels.mockReturnValue({
      data: [
        selfModelFixture({
          modelSpecId: 'aliyun-bailian/qwen3.7-plus',
          upstreamModelId: 'qwen3.7-plus',
          upstreamModelName: 'Qwen3.7 Plus 渠道模型',
          baseModelName: 'Qwen3.7 Plus',
          displayName: 'Qwen3.7 Plus'
        })
      ],
      isLoading: false,
      error: null
    });
    sharedMock.useSelfMaasModelSpecs.mockReturnValue({
      data: [modelSpecFixture()],
      isLoading: false,
      error: null
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getByLabelText('编辑个人模型'));
    const modelDialog = await screen.findByRole('dialog', { name: '编辑个人模型' });
    expect(
      within(modelDialog).getByText('aliyun-bailian/qwen3.7-plus', {
        selector: '.ant-descriptions-item-content'
      })
    ).toBeTruthy();
    expect(within(modelDialog).queryByLabelText('平台模型名称')).toBeNull();
    fireEvent.click(within(modelDialog).getByRole('button', { name: /保\s*存/ }));

    await waitFor(() =>
      expect(updateSelfMaasModel).toHaveBeenCalledWith({
        id: 'self-model-1',
        body: expect.objectContaining({
          modelSpecId: 'aliyun-bailian/qwen3.7-plus',
          upstreamModelId: 'qwen3.7-plus',
          baseModelName: 'Qwen3.7 Plus',
          displayName: 'Qwen3.7 Plus'
        })
      })
    );
  });

  it('uses model names on catalog rows without the ChatCompletion service block', () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    const { container } = renderMaasPage('/maas');

    expect(screen.queryByText('ChatCompletion 服务')).toBeNull();
    const row = container.querySelector('.maas-model-card');
    expect(row?.textContent).toContain('Qwen Plus');
    expect(row?.querySelector('.maas-model-id')).toBeNull();
  });

  it('keeps app model management actions in the personal center table', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    sharedMock.useSelfMaasModels.mockReturnValue({
      data: [selfModelFixture()],
      isLoading: false,
      error: null
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    expect(screen.queryByLabelText('复制为个人模型')).toBeNull();
    expect(document.querySelector('.maas-model-card')).toBeNull();
    fireEvent.click(screen.getByLabelText('删除个人模型'));
    expect(await screen.findByText(/确认删除 Qwen Plus/)).toBeTruthy();
    const confirmDialog = await findModalDialog('删除个人模型');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(deleteSelfMaasModel).toHaveBeenCalledWith('self-model-1'));
  });

  it('prefills asset metadata without inventing channel model fields', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    sharedMock.useSelfMaasModelSpecs.mockReturnValue({
      data: [modelSpecFixture()],
      isLoading: false,
      error: null
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getByRole('button', { name: '新建模型' }));
    const dialog = await findModalDialog('新建个人模型');

    await selectAntdOption('搜索并选择标准模型资产', 'Qwen3.7 Plus');

    expect(screen.getAllByDisplayValue('Qwen3.7 Plus').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue('1M')).toBeTruthy();
    expect(screen.getByText('标准模型资产', { selector: '.ant-divider-inner-text' })).toBeTruthy();
    await waitFor(() =>
      expect(
        within(dialog).getByText('aliyun-bailian/qwen3.7-plus', {
          selector: '.ant-descriptions-item-content'
        })
      ).toBeTruthy()
    );
    const upstreamModelIdInput = within(dialog).getByPlaceholderText(
      'GLM-5.2 / qwen-plus-latest'
    ) as HTMLInputElement;
    expect(upstreamModelIdInput.value).toBe('');
    expect((within(dialog).getByLabelText('上游模型名称') as HTMLInputElement).value).toBe('');

    fireEvent.change(upstreamModelIdInput, {
      target: { value: 'qwen3.7-plus' }
    });
    fireEvent.change(within(dialog).getByLabelText('上游模型名称'), {
      target: { value: 'Qwen3.7 Plus 渠道模型' }
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /验\s*证/ }));
    expect(await screen.findByText(/模型 ID 已匹配 Qwen3.7 Plus 公开参考/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }));
    await waitFor(() =>
      expect(createSelfMaasModel).toHaveBeenCalledWith(
        expect.objectContaining({
          modelSpecId: 'aliyun-bailian/qwen3.7-plus',
          upstreamModelId: 'qwen3.7-plus',
          displayName: 'Qwen3.7 Plus'
        })
      )
    );
  });

  it('prefills app model form from tenant or existing models', async () => {
    sharedMock.useSelfModels.mockReturnValue({
      data: [authorizedModelFixture()],
      isLoading: false
    });
    sharedMock.useSelfMaasModelSpecs.mockReturnValue({
      data: [modelSpecFixture()],
      isLoading: false,
      error: null
    });
    renderMaasPage('/profile/model-access', undefined, 'personal');

    fireEvent.click(screen.getByRole('button', { name: '新建模型' }));
    const dialog = await findModalDialog('新建个人模型');

    await selectAntdOption('搜索并选择标准模型资产', 'Qwen3.7 Plus');
    await selectAntdOption('可选，选择后复制字段作为个人模型', 'Qwen Plus');

    expect(
      within(dialog).getByText('aliyun-bailian/qwen3.7-plus', {
        selector: '.ant-descriptions-item-content'
      })
    ).toBeTruthy();
    expect(within(dialog).queryByLabelText('平台模型名称')).toBeNull();
    expect(screen.getByDisplayValue('my-qwen-plus')).toBeTruthy();
    expect(screen.getByDisplayValue('1M')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: /创\s*建/ }));
    await waitFor(() =>
      expect(createSelfMaasModel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          modelSpecId: 'aliyun-bailian/qwen3.7-plus',
          upstreamModelId: 'my-qwen-plus',
          baseModelName: 'Qwen3.7 Plus',
          displayName: 'Qwen3.7 Plus'
        })
      )
    );
  });

  it('does not render the full platform feedback card inside module rails', () => {
    renderCoreModulePage('/skills');

    expect(screen.getByText('需要新的技能?')).toBeTruthy();
    expect(screen.queryByText('平台功能反馈')).toBeNull();
  });
});

function renderCoreModulePage(path: string) {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <CoreModulePage />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function renderMaasPage(
  path: string,
  locations?: string[],
  view?: 'catalog' | 'personal' | 'detail',
  embedded = false
) {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          {locations && <LocationProbe locations={locations} />}
          <MaasPage view={view} embedded={embedded} />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  });
}

function LocationProbe({ locations }: { locations: string[] }) {
  const location = useLocation();
  locations.push(`${location.pathname}${location.search}${location.hash}`);
  return null;
}

async function selectAntdOption(placeholder: string, optionText: string) {
  const placeholderNode = screen.getByText(placeholder);
  const select = placeholderNode.closest('.ant-select');
  const trigger = select?.querySelector('[role="combobox"]');
  if (!trigger) throw new Error(`Select not found for placeholder: ${placeholder}`);
  fireEvent.mouseDown(trigger);
  fireEvent.click(await findAntdOption(optionText));
}

async function findAntdOption(text: string) {
  const nodes = await screen.findAllByText(text);
  const option = nodes.find((node) => {
    const optionNode = node.closest('.ant-select-item-option');
    const dropdown = node.closest('.ant-select-dropdown');
    return optionNode && !dropdown?.classList.contains('ant-select-dropdown-hidden');
  });
  if (!option) throw new Error(`AntD option not found: ${text}`);
  return option;
}

function gatewayAPIKeyFixture(
  overrides: Partial<ReturnType<typeof gatewayAPIKeyFixtureBase> & { token: string }> = {}
) {
  return {
    ...gatewayAPIKeyFixtureBase(),
    ...overrides
  };
}

function gatewayAPIKeyFixtureBase() {
  return {
    id: 'key-primary',
    tenantId: 'tenant-1',
    userId: 'user-1',
    name: 'Primary Key',
    purpose: 'general',
    appKind: 'api_key',
    tokenPreview: 'sk-...1111',
    status: 'active',
    lastUsedAt: null,
    expiresAt: null,
    createdAt: '2026-07-01T08:00:00Z',
    updatedAt: '2026-07-01T08:00:00Z'
  };
}

function selfProviderFixture(overrides: Partial<ReturnType<typeof selfProviderFixtureBase>> = {}) {
  return {
    ...selfProviderFixtureBase(),
    ...overrides
  };
}

function selfProviderFixtureBase() {
  return {
    id: 'self-provider-1',
    tenantId: 'tenant-1',
    providerKey: 'my-deepseek',
    name: '我的 DeepSeek 代理',
    baseUrl: 'https://api.deepseek.com',
    rpmLimit: 120,
    tpmLimit: 320000,
    status: 'active',
    hasCredential: true,
    apiKeyPreview: 'sk_...seek'
  };
}

function selfModelFixture(overrides: Partial<ReturnType<typeof selfModelFixtureBase>> = {}) {
  return {
    ...selfModelFixtureBase(),
    ...overrides
  };
}

function selfModelFixtureBase() {
  return {
    id: 'self-model-1',
    tenantId: 'tenant-1',
    providerId: 'dashscope',
    providerName: '阿里云百炼',
    providerBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelSpecId: 'aliyun-bailian/qwen3.7-plus',
    modelId: 'my-qwen-plus',
    upstreamModelId: 'qwen-plus',
    upstreamModelName: 'Qwen Plus',
    baseModelName: 'Qwen Plus',
    displayName: 'Qwen Plus',
    modelTypes: ['文本生成'],
    modelFeatures: ['OpenAI-Compatible', 'tools'],
    contextLength: 128000,
    maxOutputTokens: 32768,
    modelSource: 'closed',
    priceCurrency: 'CNY',
    inputPriceCurrency: 'CNY',
    outputPriceCurrency: 'CNY',
    cachePriceCurrency: 'CNY',
    inputPriceCentsPer1k: 1,
    outputPriceCentsPer1k: 2,
    cachePriceCentsPer1k: 0,
    implicitCacheHitPriceCentsPer1k: 0,
    explicitCacheReadPriceCentsPer1k: 0,
    explicitCacheCreate5mPriceCentsPer1k: 0,
    explicitCacheCreate1hPriceCentsPer1k: 0,
    status: 'enabled',
    createdAt: '2026-07-01T08:00:00Z',
    updatedAt: '2026-07-01T08:00:00Z'
  };
}

function modelSpecFixture() {
  return {
    id: 'aliyun-bailian/qwen3.7-plus',
    vendor: 'aliyun-bailian',
    publisher: 'Alibaba Cloud',
    officialName: 'Qwen3.7 Plus',
    baseModelName: 'Qwen3.7 Plus',
    displayName: 'Qwen3.7 Plus',
    modelTypes: ['推理模型', '文本生成'],
    modelFeatures: ['Reasoning', 'Tools'],
    modalities: ['text'],
    contextWindow: 1_000_000,
    maxOutputTokens: 32_768,
    modelSource: 'closed',
    description: '通义千问主力模型',
    openDocUrl: 'https://help.aliyun.com/zh/model-studio/models',
    status: 'stable',
    builtin: true
  };
}

function authorizedModelFixture(
  overrides: Partial<ReturnType<typeof authorizedModelFixtureBase>> = {}
) {
  return {
    ...authorizedModelFixtureBase(),
    ...overrides
  };
}

function authorizedModelFixtureBase() {
  return {
    modelCatalogId: 'catalog-qwen-plus',
    modelId: 'qwen-plus',
    upstreamModelId: 'qwen-plus',
    upstreamModelName: 'Qwen Plus',
    baseModelName: 'Qwen Plus',
    displayName: 'Qwen Plus',
    modelTypes: ['文本生成'],
    modelFeatures: ['OpenAI-Compatible', 'tools'],
    contextLength: 128000,
    maxOutputTokens: 65536,
    providerId: 'dashscope',
    providerKey: 'dashscope',
    providerName: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    priceCurrency: 'CNY',
    inputPriceCurrency: 'CNY',
    outputPriceCurrency: 'CNY',
    cachePriceCurrency: 'CNY',
    inputPriceCentsPer1k: 1,
    outputPriceCentsPer1k: 2,
    cachePriceCentsPer1k: 0,
    implicitCacheHitPriceCentsPer1k: 0,
    explicitCacheReadPriceCentsPer1k: 0,
    explicitCacheCreate5mPriceCentsPer1k: 0,
    explicitCacheCreate1hPriceCentsPer1k: 0
  };
}

function protocolRouteGraphFixture(
  edges: Array<{
    ingressProtocol: string;
    upstreamProtocol: string;
    strategy: string;
  }> = [
    {
      ingressProtocol: 'openai.chat',
      upstreamProtocol: 'openai.chat',
      strategy: 'native'
    }
  ]
) {
  return {
    modelId: 'qwen-plus',
    protocols: edges.map((edge) => edge.ingressProtocol),
    edges
  };
}

function modelReferenceCatalogFixture(): ModelReferenceCatalog {
  const model = modelSpecFixture();
  return {
    version: 'test-catalog',
    verifiedAt: '2026-07-01',
    providers: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        company: 'DeepSeek',
        kind: 'deepseek',
        aliases: [],
        baseUrls: ['https://api.deepseek.com'],
        websiteUrl: 'https://www.deepseek.com',
        docsUrl: 'https://api-docs.deepseek.com',
        region: 'CN',
        description: 'Test provider template'
      }
    ],
    models: [
      {
        id: model.id,
        providerId: model.vendor,
        displayName: model.displayName,
        publisher: model.publisher,
        status: 'stable',
        modelSource: 'closed',
        modelIds: ['qwen3.7-plus'],
        defaultModelId: 'qwen3.7-plus',
        aliases: [],
        modelTypes: model.modelTypes,
        capabilities: model.modelFeatures,
        modalities: ['text'],
        contextLength: model.contextWindow,
        maxOutputTokens: model.maxOutputTokens,
        description: model.description,
        strengths: [],
        pricingNote: '',
        docsUrl: model.openDocUrl,
        sourceUrls: [model.openDocUrl],
        verifiedAt: '2026-07-01'
      }
    ]
  };
}
