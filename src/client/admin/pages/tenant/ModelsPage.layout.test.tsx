import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModelsPage from './ModelsPage';

const {
  catalogRows,
  catalogQuery,
  modelSpecRows,
  mutation,
  providerRows,
  refetch,
  updateCatalogMutation,
  setDefaultMutation,
  grantsState,
  viewport
} = vi.hoisted(() => ({
  catalogRows: [] as Array<Record<string, unknown>>,
  catalogQuery: vi.fn(),
  modelSpecRows: [] as Array<Record<string, unknown>>,
  setDefaultMutation: vi.fn(),
  mutation: {
    isPending: false,
    mutateAsync: vi.fn()
  },
  providerRows: [] as Array<Record<string, unknown>>,
  refetch: vi.fn(),
  updateCatalogMutation: {
    isPending: false,
    mutateAsync: vi.fn(async (): Promise<void> => {
      return;
    })
  },
  grantsState: {
    data: [] as Array<Record<string, unknown>>,
    isLoading: false,
    error: null as unknown
  },
  viewport: { width: 375 }
}));

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { tenantId: 'Tenant123456' } })
}));

vi.mock('@keeco/shared/hooks', () => ({
  useCatalog: () => ({ data: [], isLoading: false, error: null }),
  useCatalogDefault: () => ({ data: { modelCatalogId: null } }),
  useSetCatalogDefault: () => ({ mutateAsync: setDefaultMutation, isPending: false }),
  useCatalogTable: (params: unknown) => {
    catalogQuery(params);
    return {
      data: {
        data: catalogRows,
        pagination: { current: 1, pageSize: 10, total: catalogRows.length }
      },
      isLoading: false,
      error: null,
      refetch
    };
  },
  useCreateCatalog: () => mutation,
  useCreateGrant: () => mutation,
  useCreateProviderRoute: () => mutation,
  useDeleteCatalog: () => mutation,
  useDeleteGrant: () => mutation,
  useDeleteProviderRoute: () => mutation,
  useGrants: () => ({
    data: grantsState.data,
    isLoading: grantsState.isLoading,
    error: grantsState.error
  }),
  useModelSpecs: () => ({ data: modelSpecRows, isLoading: false, error: null }),
  useProtocolSpecs: () => ({ data: [], isLoading: false, error: null }),
  useProviderProtocolChecks: () => ({ data: [], isLoading: false, error: null }),
  useProviderRoutes: () => ({
    data: [],
    isLoading: false,
    error: null,
    refetch
  }),
  useProviders: () => ({ data: providerRows, isLoading: false, error: null }),
  useUpdateCatalog: () => updateCatalogMutation,
  useUpdateProviderRoute: () => mutation
}));

function normalizeText(value: string) {
  return value.replace(/\s+/g, '');
}

function queryButton(name: string, scope: ParentNode = document): HTMLButtonElement | null {
  const normalizedName = normalizeText(name);
  return (
    Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) =>
        normalizeText(button.getAttribute('aria-label') ?? '') === normalizedName ||
        normalizeText(button.textContent ?? '') === normalizedName
    ) ?? null
  );
}

function getButton(name: string, scope: ParentNode = document): HTMLButtonElement {
  const button = queryButton(name, scope);
  if (!button) {
    throw new Error(`Button not found: ${name}`);
  }
  return button;
}

function queryColumnHeader(name: string): HTMLTableCellElement | null {
  const normalizedName = normalizeText(name);
  return (
    Array.from(document.querySelectorAll<HTMLTableCellElement>('th')).find(
      (header) => normalizeText(header.textContent ?? '') === normalizedName
    ) ?? null
  );
}

function getColumnHeader(name: string): HTMLTableCellElement {
  const header = queryColumnHeader(name);
  if (!header) {
    throw new Error(`Column header not found: ${name}`);
  }
  return header;
}

function getSwitch(name: string): HTMLButtonElement {
  const element = document.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${name}"]`
  );
  if (!element) {
    throw new Error(`Switch not found: ${name}`);
  }
  return element;
}

function queryDialog(title: string): HTMLElement | null {
  const normalizedTitle = normalizeText(title);
  const titleElement = Array.from(document.querySelectorAll<HTMLElement>('.ant-modal-title')).find(
    (element) => normalizeText(element.textContent ?? '') === normalizedTitle
  );
  return titleElement?.closest<HTMLElement>('[role="dialog"]') ?? null;
}

async function findDialog(title: string): Promise<HTMLElement> {
  return waitFor(() => {
    const dialog = queryDialog(title);
    if (!dialog) {
      throw new Error(`Dialog not found: ${title}`);
    }
    return dialog;
  });
}

describe('ModelsPage layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateCatalogMutation.mutateAsync.mockReset();
    updateCatalogMutation.mutateAsync.mockResolvedValue(undefined);
    catalogRows.length = 0;
    modelSpecRows.length = 0;
    providerRows.length = 0;
    grantsState.data = [];
    grantsState.isLoading = false;
    grantsState.error = null;
    viewport.width = 375;
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: matchesViewport(query, viewport.width),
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
    vi.stubGlobal('open', vi.fn());
    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getComputedStyle(element));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('restores URL filters into the actual catalog query and clears them on reset', async () => {
    viewport.width = 1440;
    render(
      <AntdApp>
        <MemoryRouter
          initialEntries={[
            '/tenant/models?tid=Tenant123456&q=GPT&status=disabled&modelSource=open&page=2&pageSize=20'
          ]}
        >
          <Routes>
            <Route path="/tenant/models" element={<ModelsPage />} />
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );
    await waitFor(() =>
      expect(catalogQuery).toHaveBeenLastCalledWith(
        expect.objectContaining({
          search: 'GPT',
          status: 'disabled',
          modelSource: 'open',
          page: 2,
          pageSize: 20
        })
      )
    );
    expect(screen.getByDisplayValue('GPT')).toBeTruthy();
    fireEvent.click(getButton('重置'));
    await waitFor(() =>
      expect(catalogQuery).toHaveBeenLastCalledWith(
        expect.objectContaining({
          search: undefined,
          status: undefined,
          modelSource: undefined,
          page: 1,
          pageSize: 20
        })
      )
    );
  });

  it('sets a library default from the model row without editing user preferences', async () => {
    viewport.width = 1440;
    const model = catalogFixture();
    catalogRows.push(model);
    renderModelsPage();
    fireEvent.click(getButton('更多操作'));
    fireEvent.click(await screen.findByText('设为默认'));
    await waitFor(() => expect(setDefaultMutation).toHaveBeenCalledWith(model.id));
  });

  it('uses one concise ProTable workspace without decorative metrics', () => {
    viewport.width = 1440;
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/models?tid=Tenant123456']}>
          <Routes>
            <Route path="/tenant/models" element={<ModelsPage />} />
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    expect(document.querySelector('.tenant-models-page')).toBeTruthy();
    expect(document.querySelector('.data-pro-table')).toBeTruthy();
    expect(document.querySelector('.ant-pro-table')).toBeTruthy();
    expect(getButton('添加模型')).toBeTruthy();
    expect(document.querySelector('[id$="_modelSource"]')?.getAttribute('role')).toBe('combobox');
    expect(queryColumnHeader('协议验证')).toBeNull();
    expect(screen.queryByText('模型总数')).toBeNull();
    expect(screen.queryByText('已启用模型')).toBeNull();
  });

  it('uses the approved desktop widths and separates status from source', () => {
    viewport.width = 1440;
    catalogRows.push(catalogFixture());
    renderModelsPage();

    expect(getColumnHeader('状态')).toBeTruthy();
    expect(getColumnHeader('来源')).toBeTruthy();
    expect(document.querySelector('[id$="_modelSource"]')?.getAttribute('role')).toBe('combobox');
    expect(screen.getByText('闭源')).toBeTruthy();

    const widths = Array.from(
      document.querySelectorAll<HTMLElement>('.tenant-models-table .ant-table-header colgroup col')
    ).map((column) => column.style.width);
    expect(widths).toEqual(['20%', '11%', '16%', '13%', '8%', '6%', '8%', '18%']);

    for (const action of ['编辑', '查看模型 GLM-5 的网关请求', '删除']) {
      expect(getButton(action)).toBeTruthy();
    }
    expect(queryButton('协议探测')).toBeNull();
    expect(queryButton('候选路由')).toBeNull();
    expect(getButton('更多操作')).toBeTruthy();
  });

  it.each([
    {
      width: 390,
      visible: ['模型', '状态', '来源', '操作'],
      hidden: ['供应商', '能力与上下文', '定价 /1M', '全员可用'],
      visibleActions: ['编辑'],
      overflowActions: ['查看模型 GLM-5 的网关请求', '删除'],
      expectMoreActions: true
    },
    {
      width: 768,
      visible: ['模型', '供应商', '定价 /1M', '状态', '来源', '操作'],
      hidden: ['能力与上下文', '全员可用'],
      visibleActions: ['编辑', '查看模型 GLM-5 的网关请求'],
      overflowActions: ['删除'],
      expectMoreActions: true
    },
    {
      width: 1024,
      visible: ['模型', '供应商', '能力与上下文', '定价 /1M', '状态', '来源', '全员可用', '操作'],
      hidden: [] as string[],
      visibleActions: ['编辑', '查看模型 GLM-5 的网关请求', '删除'],
      overflowActions: [] as string[],
      expectMoreActions: true
    },
    {
      width: 1440,
      visible: ['模型', '供应商', '能力与上下文', '定价 /1M', '状态', '来源', '全员可用', '操作'],
      hidden: [] as string[],
      visibleActions: ['编辑', '查看模型 GLM-5 的网关请求', '删除'],
      overflowActions: [] as string[],
      expectMoreActions: true
    }
  ])(
    'keeps overflow inside ProTable at $width px',
    ({ width, visible, hidden, visibleActions, overflowActions, expectMoreActions }) => {
      viewport.width = width;
      catalogRows.push(catalogFixture());
      renderModelsPage();

      for (const column of visible) {
        expect(getColumnHeader(column)).toBeTruthy();
      }
      for (const column of hidden) {
        expect(queryColumnHeader(column)).toBeNull();
      }
      for (const action of visibleActions) {
        expect(getButton(action)).toBeTruthy();
      }
      for (const action of overflowActions) {
        expect(queryButton(action)).toBeNull();
      }
      if (expectMoreActions) {
        expect(getButton('更多操作')).toBeTruthy();
      } else {
        expect(getButton('更多操作')).toBeTruthy();
      }

      const tableScroller = document.querySelector<HTMLElement>(
        '.tenant-models-table .ant-table-body, .tenant-models-table .ant-table-content'
      );
      const table = tableScroller?.querySelector<HTMLTableElement>('table');
      expect(table?.style.tableLayout).toBe('auto');
      expect(tableScroller?.style.overflowX).toBe('auto');
      expect(document.querySelector<HTMLElement>('.tenant-models-page')?.style.overflowX).toBe('');
    }
  );

  it('constrains the page grid and keeps all row actions on one line', () => {
    viewport.width = 390;
    catalogRows.push(catalogFixture());
    renderModelsPage();

    const page = document.querySelector<HTMLElement>('.tenant-models-page');
    const actions = document.querySelector<HTMLElement>(
      '.tenant-models-table .tm-table-action-group'
    );

    expect(page).toBeTruthy();
    expect(window.getComputedStyle(page!).gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(actions?.classList.contains('tenant-model-row-actions')).toBe(true);
    expect(window.getComputedStyle(actions!).flexWrap).toBe('nowrap');
    expect(window.getComputedStyle(actions!).maxWidth).toBe('none');
  });

  it('keeps primary prices visible and constrains secondary price details', async () => {
    viewport.width = 1440;
    providerRows.push({
      id: 'Provider1234',
      tenantId: 'Tenant123456',
      providerKey: 'zai',
      name: 'Z.AI',
      baseUrl: 'https://api.z.ai',
      rpmLimit: 0,
      tpmLimit: 0,
      status: 'active',
      hasCredential: true,
      credentialStatus: 'ok'
    });
    catalogRows.push(catalogFixture());

    renderModelsPage();

    expect(screen.getByText('输入')).toBeTruthy();
    expect(screen.getByText('输出')).toBeTruthy();
    expect(getSwitch('价格单位')).toBeTruthy();
    const detailButton = getButton('价格详情');
    fireEvent.click(detailButton);

    expect(await screen.findByText('隐式缓存命中')).toBeTruthy();
    const pricePopover = document.querySelector<HTMLElement>('.model-price-popover');
    expect(pricePopover).toBeTruthy();
    expect(pricePopover?.style.width).toBe('320px');
  });

  it('keeps an enabled status server-backed when confirmation is cancelled', async () => {
    viewport.width = 1440;
    catalogRows.push(catalogFixture());
    renderModelsPage();

    const statusSwitch = getSwitch('GLM-5，当前已启用，点击停用');
    expect(statusSwitch.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(statusSwitch);
    const dialog = await findDialog('停用模型 GLM-5?');
    expect(updateCatalogMutation.mutateAsync).not.toHaveBeenCalled();
    expect(statusSwitch.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(getButton('取消', dialog));
    await waitFor(() => expect(queryDialog('停用模型 GLM-5?')).toBeNull());
    expect(updateCatalogMutation.mutateAsync).not.toHaveBeenCalled();
    expect(statusSwitch.getAttribute('aria-checked')).toBe('true');
  });

  it.each([
    {
      status: 'enabled',
      currentLabel: '已启用',
      action: '停用',
      nextStatus: 'disabled',
      checked: 'true'
    },
    {
      status: 'disabled',
      currentLabel: '已停用',
      action: '启用',
      nextStatus: 'enabled',
      checked: 'false'
    }
  ] as const)(
    'confirms $action before sending status $nextStatus',
    async ({ status, currentLabel, action, nextStatus, checked }) => {
      viewport.width = 1440;
      catalogRows.push(catalogFixture({ status }));
      renderModelsPage();

      const statusSwitch = getSwitch(`GLM-5，当前${currentLabel}，点击${action}`);
      expect(statusSwitch.getAttribute('aria-checked')).toBe(checked);

      fireEvent.click(statusSwitch);
      const dialog = await findDialog(`${action}模型 GLM-5?`);
      expect(updateCatalogMutation.mutateAsync).not.toHaveBeenCalled();

      fireEvent.click(getButton(`确认${action}`, dialog));
      await waitFor(() =>
        expect(updateCatalogMutation.mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'Catalog1234',
            body: expect.objectContaining({ status: nextStatus })
          })
        )
      );
      expect(statusSwitch.getAttribute('aria-checked')).toBe(checked);
    }
  );

  it('keeps the server-backed state and reports a failed status update', async () => {
    viewport.width = 1440;
    catalogRows.push(catalogFixture());
    updateCatalogMutation.mutateAsync.mockRejectedValueOnce(new Error('状态接口失败'));
    renderModelsPage();

    const statusSwitch = getSwitch('GLM-5，当前已启用，点击停用');
    fireEvent.click(statusSwitch);
    const dialog = await findDialog('停用模型 GLM-5?');
    fireEvent.click(getButton('确认停用', dialog));

    expect(await screen.findByText('状态接口失败')).toBeTruthy();
    expect(statusSwitch.getAttribute('aria-checked')).toBe('true');
  });

  it('shows status loading only on the model being updated', async () => {
    viewport.width = 1440;
    catalogRows.push(
      catalogFixture(),
      catalogFixture({
        id: 'Catalog5678',
        displayName: 'GLM-4',
        modelId: 'glm-4',
        status: 'disabled'
      })
    );
    let releaseUpdate: (() => void) | undefined;
    updateCatalogMutation.mutateAsync.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseUpdate = resolve;
        })
    );
    renderModelsPage();

    const updatedSwitch = getSwitch('GLM-5，当前已启用，点击停用');
    const untouchedSwitch = getSwitch('GLM-4，当前已停用，点击启用');
    fireEvent.click(updatedSwitch);
    const dialog = await findDialog('停用模型 GLM-5?');
    fireEvent.click(getButton('确认停用', dialog));

    await waitFor(() => expect(updatedSwitch.classList.contains('ant-switch-loading')).toBe(true));
    expect(untouchedSwitch.classList.contains('ant-switch-loading')).toBe(false);

    await act(async () => {
      releaseUpdate?.();
    });
    await waitFor(() => expect(updatedSwitch.classList.contains('ant-switch-loading')).toBe(false));
  });

  it('prioritizes essential columns and actions on narrow screens', () => {
    catalogRows.push(catalogFixture());
    renderModelsPage();

    expect(document.querySelector('.ant-table-cell-fix-left')).toBeNull();
    expect(document.querySelector('.ant-table-cell-fix-right')).toBeNull();
    expect(getColumnHeader('模型')).toBeTruthy();
    expect(getColumnHeader('状态')).toBeTruthy();
    expect(getColumnHeader('操作')).toBeTruthy();
    expect(queryColumnHeader('能力与上下文')).toBeNull();
    expect(queryColumnHeader('协议验证')).toBeNull();
    expect(document.querySelector('button[role="switch"][aria-label="价格单位"]')).toBeNull();
    expect(getButton('更多页面操作')).toBeTruthy();
    expect(getButton('编辑')).toBeTruthy();
    expect(getButton('更多操作')).toBeTruthy();
    expect(queryButton('候选路由')).toBeNull();
  });

  it('adds business context progressively on tablet screens', () => {
    viewport.width = 900;
    catalogRows.push(catalogFixture());
    renderModelsPage();

    expect(document.querySelector('.ant-table-cell-fix-left')).toBeNull();
    expect(document.querySelector('.ant-table-cell-fix-right')).toBeNull();
    expect(getColumnHeader('供应商')).toBeTruthy();
    expect(getColumnHeader('定价 /1M')).toBeTruthy();
    expect(queryColumnHeader('能力与上下文')).toBeNull();
    expect(queryColumnHeader('协议验证')).toBeNull();
    expect(queryColumnHeader('全员可用')).toBeNull();
    expect(getSwitch('价格单位')).toBeTruthy();
    expect(queryButton('更多页面操作')).toBeNull();
    expect(getButton('编辑')).toBeTruthy();
    expect(getButton('查看模型 GLM-5 的网关请求')).toBeTruthy();
    expect(queryButton('候选路由')).toBeNull();
    expect(getButton('更多操作')).toBeTruthy();
  });

  it('opens model detail in a new tab when a row is clicked', () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    catalogRows.push(catalogFixture());
    renderModelsPage();

    const row = screen.getByText('GLM-5').closest('tr');
    expect(row).toBeTruthy();
    fireEvent.click(row!);
    expect(open).toHaveBeenCalledWith(
      '/tenant/models?tid=Tenant123456&id=Catalog1234',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('preserves mixed currencies, unconfigured rates and media pricing in the list editor', async () => {
    const pricing = {
      'openai.images.generations': { unit: 'image', pricePerUnit: '0.02', reserveTokens: 1024 }
    };
    catalogRows.push(
      catalogFixture({
        name: 'GLM-5',
        priceCurrency: 'USD',
        inputPriceCurrency: 'USD',
        outputPriceCurrency: 'CNY',
        cachePriceCurrency: 'USD',
        contextLength: null,
        priceTiers: [
          { minInputTokens: 0, maxInputTokens: 32000, implicitCacheHitPricePer1k: 0 },
          { minInputTokens: 32000, outputPricePer1k: 0.035 }
        ],
        i18n: {
          defaultLocale: 'zh-CN',
          translations: {
            'zh-CN': { name: '中文模型', description: '中文描述' },
            en: { name: 'Original English model', description: 'English description' }
          }
        },
        webSearchEnabled: false,
        inferencePricing: pricing
      })
    );
    modelSpecRows.push({
      id: 'zai/glm-5',
      vendor: 'zai',
      publisher: 'Z.AI',
      officialName: 'GLM-5',
      baseModelName: 'GLM-5',
      displayName: 'GLM-5',
      modelTypes: ['多模态'],
      modelFeatures: ['Tools'],
      modalities: ['text', 'image'],
      contextWindow: 131072,
      maxOutputTokens: 65536,
      modelSource: 'closed',
      status: 'stable',
      builtin: false,
      protocolCapabilities: { 'openai.images.generations': { nonStreaming: true } }
    });
    providerRows.push({ id: 'Provider1234', name: 'Z.AI', providerKey: 'zai', status: 'active' });
    renderModelsPage();
    fireEvent.click(getButton('编辑'));
    const dialog = await findDialog('编辑渠道模型');
    const policy = screen.getByLabelText('允许模型原生联网搜索');
    expect(policy.getAttribute('aria-checked')).toBe('false');
    expect(
      document.querySelector('[id$="_inferencePricing_openai.images.generations_unit"]')
    ).toBeTruthy();
    fireEvent.click(policy);
    expect(screen.getByLabelText('名称')).toHaveProperty('value', 'GLM-5');
    expect(screen.getByLabelText('显示名称 · 简体中文')).toHaveProperty('value', '中文模型');
    expect(screen.getByLabelText('显示名称 · English')).toHaveProperty(
      'value',
      'Original English model'
    );
    fireEvent.change(screen.getByLabelText('显示名称 · English'), {
      target: { value: 'English model' }
    });
    fireEvent.click(getButton('保存', dialog));
    await waitFor(() => expect(updateCatalogMutation.mutateAsync).toHaveBeenCalledOnce());
    expect(updateCatalogMutation.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'Catalog1234',
        body: expect.objectContaining({
          name: 'GLM-5',
          i18n: {
            defaultLocale: 'zh-CN',
            translations: {
              'zh-CN': { name: '中文模型', description: '中文描述' },
              en: { name: 'English model', description: 'English description' }
            }
          },
          webSearchEnabled: true,
          contextLength: undefined,
          pricing: expect.objectContaining({
            inferencePricing: pricing,
            inputCurrency: 'USD',
            outputCurrency: 'CNY',
            cacheCurrency: 'USD',
            priceTiers: [
              expect.objectContaining({ implicitCacheHitPricePer1k: 0 }),
              expect.objectContaining({
                outputPricePer1k: 0.035,
                reasoningOutputPricePer1k: undefined
              })
            ]
          })
        })
      })
    );
  });

  it('shows读取失败 in the全员可用 column when the grants query fails', () => {
    viewport.width = 1024;
    grantsState.data = [];
    grantsState.isLoading = false;
    grantsState.error = new Error('权限接口不可用');
    catalogRows.push(catalogFixture());
    renderModelsPage();

    expect(getColumnHeader('全员可用')).toBeTruthy();
    // Switch should not render
    expect(document.querySelector('button[role="switch"][aria-label="GLM-5 全员可用"]')).toBeNull();
    // Inline failure label must appear instead
    expect(screen.getAllByText('读取失败').length).toBeGreaterThan(0);
  });
});

function catalogFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'Catalog1234',
    tenantId: 'Tenant123456',
    providerId: 'Provider1234',
    modelSpecId: 'zai/glm-5',
    modelId: 'glm-5',
    upstreamModelId: 'glm-5',
    upstreamModelName: 'GLM-5',
    baseModelName: 'GLM-5',
    displayName: 'GLM-5',
    modelVendor: 'Z.AI',
    modelTypes: ['推理模型'],
    modelFeatures: ['工具调用'],
    contextLength: 131_072,
    modelSource: 'closed',
    priceCurrency: 'CNY',
    inputPriceCurrency: 'CNY',
    outputPriceCurrency: 'CNY',
    cachePriceCurrency: 'CNY',
    inputPriceCentsPer1k: 1,
    outputPriceCentsPer1k: 2,
    cachePriceCentsPer1k: 0.2,
    implicitCacheHitPriceCentsPer1k: 0.2,
    explicitCacheReadPriceCentsPer1k: 0.3,
    explicitCacheCreate5mPriceCentsPer1k: 0.4,
    explicitCacheCreate1hPriceCentsPer1k: 0,
    inputPricePer1k: 0.01,
    outputPricePer1k: 0.02,
    implicitCacheHitPricePer1k: 0.002,
    explicitCacheReadPricePer1k: 0.003,
    cacheCreationPricePer1k: 0.004,
    reasoningOutputPricePer1k: 0.005,
    imageOutputPricePer1k: 0.006,
    maxOutputTokens: 65_536,
    status: 'enabled',
    ...overrides
  };
}

function renderModelsPage() {
  return render(
    <AntdApp>
      <MemoryRouter initialEntries={['/tenant/models?tid=Tenant123456']}>
        <Routes>
          <Route path="/tenant/models" element={<ModelsPage />} />
        </Routes>
      </MemoryRouter>
    </AntdApp>
  );
}

function matchesViewport(query: string, width: number) {
  const minWidth = query.match(/min-width:\s*(\d+)px/);
  const maxWidth = query.match(/max-width:\s*(\d+)px/);
  if (minWidth && width < Number(minWidth[1])) return false;
  if (maxWidth && width > Number(maxWidth[1])) return false;
  return true;
}
