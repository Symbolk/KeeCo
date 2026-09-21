import { App as AntApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ApiError, type PluginCatalogItem, type PluginOfferDetail } from '../api';

const api = vi.hoisted(() => ({
  listOffers: vi.fn(),
  getOffer: vi.fn()
}));

vi.mock('../api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api')>();
  return { ...original, pluginMarketApi: api };
});

import { PluginCatalogSurface } from './PluginCatalogSurface';

const digest = `sha256:${'a'.repeat(64)}`;
const baseModel: PluginCatalogItem = {
  display: {
    name: 'platform model',
    summary: 'Platform model plugin',
    providerName: 'Tongmin platform',
    icon: '',
    abilities: ['generate'],
    labels: { contract: 'harness.model.v1', category: 'model' }
  },
  latestKnown: { offerId: 'platform-model-base', revisionId: 'revision-1', digest },
  source: 'system',
  contract: 'harness.model.v1',
  assemblyClass: 'structural',
  availability: {
    offer: { offerId: 'platform-model-base', revisionId: 'revision-1', digest },
    status: 'available',
    sourceRevisionId: 'projection-1',
    sourceRevisionDigest: digest,
    observedAt: '2026-08-26T00:00:00Z',
    reasonCode: 'ready',
    observationDigest: digest
  },
  createdAt: '2026-08-26T00:00:00Z'
};

const platformModel: PluginCatalogItem = {
  ...baseModel,
  display: {
    ...baseModel.display,
    name: 'platform model',
    summary: 'Platform model plugin',
    providerName: 'Tongmin platform',
    abilities: ['describe']
  },
  latestKnown: { ...baseModel.latestKnown, offerId: 'platform-model' },
  availability: baseModel.availability
    ? {
        ...baseModel.availability,
        offer: { ...baseModel.availability.offer, offerId: 'platform-model' }
      }
    : undefined
};

const runtimeTool: PluginCatalogItem = {
  ...baseModel,
  display: {
    ...baseModel.display,
    name: 'customer lookup',
    summary: 'Find customer records during a collaboration',
    providerName: 'Enterprise data',
    abilities: ['read'],
    labels: { configuration: 'required', contract: 'harness.tool.v1', category: 'tool' }
  },
  latestKnown: { ...baseModel.latestKnown, offerId: 'customer-lookup' },
  source: 'plugin',
  contract: 'harness.tool.v1',
  assemblyClass: 'execution_extension',
  availability: baseModel.availability
    ? {
        ...baseModel.availability,
        offer: { ...baseModel.availability.offer, offerId: 'customer-lookup' },
        status: 'unavailable',
        reasonCode: 'plugin_unconfigured'
      }
    : undefined
};

describe('PluginCatalogSurface', () => {
  beforeEach(() => {
    api.listOffers.mockResolvedValue({
      items: [platformModel, runtimeTool],
      nextCursor: ''
    });
    api.getOffer.mockResolvedValue({} as PluginOfferDetail);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows registered deployments without claiming an upstream health check passed', async () => {
    api.listOffers.mockResolvedValue({
      items: [
        {
          ...runtimeTool,
          availability: {
            ...runtimeTool.availability!,
            status: 'unknown',
            reasonCode: 'deployment_registered'
          }
        }
      ],
      nextCursor: ''
    });
    renderSurface('library');
    expect(await screen.findByText('customer lookup')).toBeTruthy();
    expect(screen.getByText('已部署 · 状态待确认')).toBeTruthy();
    expect(screen.queryByText('可用')).toBeNull();
  });

  it('shows product categories and one availability state with searchable catalog cards', async () => {
    renderSurface('library');

    expect(await screen.findByLabelText('插件目录')).toBeTruthy();
    expect(await screen.findByText('platform model')).toBeTruthy();
    expect(screen.getByLabelText('插件分类')).toBeTruthy();
    expect(screen.getByRole('option', { name: '全部' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: '工具' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '模型' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '沙箱' })).toBeNull();
    expect(screen.getByLabelText('搜索插件')).toBeTruthy();
    expect(screen.getByText('未配置')).toBeTruthy();
    expect(screen.queryByText('需要配置')).toBeNull();
    expect(screen.queryByText('harness.model.v1')).toBeNull();
    expect(screen.queryByText('harness.tool.v1')).toBeNull();
    for (const card of document.querySelectorAll('.plugin-catalog-card')) {
      expect(within(card as HTMLElement).getAllByRole('button', { name: '查看详情' })).toHaveLength(
        1
      );
    }

    expect(screen.queryByText('Cordis Plugin')).toBeNull();
    expect(screen.queryByRole('heading', { name: '插件' })).toBeNull();
    expect(screen.queryByText('当前可用')).toBeNull();
    expect(screen.queryByText('需要关注')).toBeNull();
    expect(screen.queryByRole('button', { name: '打开智能体装配' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开工作流装配' })).toBeNull();
    expect(screen.queryByRole('button', { name: '去智能体装配' })).toBeNull();
    expect(screen.queryByRole('button', { name: '去工作流装配' })).toBeNull();
    expect(screen.queryByRole('button', { name: '怎么使用' })).toBeNull();
  });

  it('filters offers by declared category without sending a legacy kind query', async () => {
    renderSurface('library');
    await screen.findByText('platform model');

    fireEvent.click(screen.getByRole('option', { name: '工具' }));

    await waitFor(() => {
      expect(screen.queryByText('platform model')).toBeNull();
      expect(screen.getByText('customer lookup')).toBeTruthy();
    });
    expect(api.listOffers.mock.calls.every(([filter]) => !('kind' in filter))).toBe(true);
    expect(screen.getByRole('option', { name: '工具' }).getAttribute('aria-selected')).toBe('true');
  });

  it('filters visible cards by search text', async () => {
    renderSurface('library');
    await screen.findByText('platform model');

    fireEvent.change(screen.getByLabelText('搜索插件'), { target: { value: 'customer' } });

    expect(screen.queryByText('platform model')).toBeNull();
    expect(screen.getByText('customer lookup')).toBeTruthy();
  });

  it('switches between compact list and grid while retaining the active search', async () => {
    renderSurface('library');
    await screen.findByText('platform model');
    expect(screen.getByRole('button', { name: '列表视图', pressed: true })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('搜索插件'), { target: { value: 'customer' } });
    fireEvent.click(screen.getByRole('button', { name: '网格视图' }));
    expect(document.querySelector('.plugin-catalog-grid.is-grid')).toBeTruthy();
    expect(screen.getByText('customer lookup')).toBeTruthy();
    expect(screen.queryByText('platform model')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(document.querySelector('.plugin-catalog-grid.is-list')).toBeTruthy();
    expect((screen.getByLabelText('搜索插件') as HTMLInputElement).value).toBe('customer');
  });

  it('sends contract tags to the catalog API and resets the page cursor', async () => {
    let staleCursorRequests = 0;
    api.listOffers.mockImplementation(async (filter) => {
      if (filter.contract && filter.cursor) {
        staleCursorRequests++;
        throw new Error('cursor belongs to the previous filter');
      }
      if (filter.contract) return { items: [runtimeTool], nextCursor: '' };
      if (filter.cursor) return { items: [runtimeTool], nextCursor: '' };
      return { items: [platformModel], nextCursor: 'page-2' };
    });
    renderSurface('library');
    await screen.findByText('platform model');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await screen.findByText('customer lookup');

    const tags = within(screen.getByRole('group', { name: '按合同筛选插件' }));
    fireEvent.click(tags.getByRole('button', { name: '工具 tool' }));
    await waitFor(() =>
      expect(api.listOffers).toHaveBeenCalledWith(
        expect.objectContaining({ contract: 'harness.tool.v1', cursor: undefined }),
        expect.any(AbortSignal)
      )
    );
    expect(tags.getByRole('button', { name: '工具 tool' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.getByText('customer lookup')).toBeTruthy();
    expect(screen.queryByText('platform model')).toBeNull();
    expect(staleCursorRequests).toBe(0);
    fireEvent.click(tags.getByRole('button', { name: '全部' }));
    await screen.findByText('platform model');
  });

  it('searches by the Chinese contract name independently of the business category', async () => {
    api.listOffers.mockResolvedValue({
      items: [
        platformModel,
        { ...runtimeTool, display: { ...runtimeTool.display, labels: { category: 'office' } } }
      ],
      nextCursor: ''
    });
    renderSurface('library');
    await screen.findByText('platform model');
    fireEvent.change(screen.getByLabelText('搜索插件'), { target: { value: '工具' } });
    expect(screen.queryByText('platform model')).toBeNull();
    expect(screen.getByText('customer lookup')).toBeTruthy();
  });

  it('keeps tenant governance inspect-only on the catalog card', async () => {
    renderSurface('governance');

    expect(await screen.findByText('platform model')).toBeTruthy();
    expect(screen.getByLabelText('插件治理目录')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '查看详情' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '去智能体装配' })).toBeNull();
    expect(screen.queryByRole('button', { name: '去工作流装配' })).toBeNull();
  });

  it('opens offer details from a catalog card', async () => {
    api.getOffer.mockResolvedValue({
      offer: {
        display: runtimeTool.display,
        source: runtimeTool.source,
        contract: runtimeTool.contract,
        assemblyClass: runtimeTool.assemblyClass,
        interface: { allowedOperations: ['read'] },
        dependencies: []
      },
      availability: runtimeTool.availability,
      createdAt: '2026-08-30T00:00:00Z'
    } as unknown as PluginOfferDetail);

    renderSurface('governance');
    const card = (await screen.findByText('customer lookup')).closest('.plugin-catalog-card');
    expect(card).toBeTruthy();
    fireEvent.click(within(card as HTMLElement).getAllByRole('button', { name: '查看详情' })[0]);

    expect(await screen.findByText('装配时机')).toBeTruthy();
    expect(screen.getByText('协作中可插拔')).toBeTruthy();
    expect(api.getOffer).toHaveBeenCalled();
  });

  it('hands library catalog cards to the host instead of opening a drawer', async () => {
    const onOpenDetail = vi.fn();
    renderSurface('library', '/', onOpenDetail);
    const card = (await screen.findByText('customer lookup')).closest('.plugin-catalog-card');
    expect(card).toBeTruthy();
    fireEvent.click(within(card as HTMLElement).getAllByRole('button', { name: '查看详情' })[0]);

    expect(onOpenDetail).toHaveBeenCalledWith(runtimeTool);
    expect(screen.queryByText('装配时机')).toBeNull();
    expect(api.getOffer).not.toHaveBeenCalled();
  });

  it('does not expose internal server messages when the catalog fails', async () => {
    api.listOffers.mockRejectedValue(
      new ApiError(500, 'An internal error occurred. [internal_error]', {
        code: 'internal_error'
      })
    );

    renderSurface('library');

    expect(await screen.findByText('插件目录加载失败')).toBeTruthy();
    expect(screen.getByText('插件服务处理异常，请稍后重试。')).toBeTruthy();
    expect(screen.queryByText(/internal_error|An internal error occurred/)).toBeNull();
  });
});

function renderSurface(
  mode: 'library' | 'governance',
  initialUrl = '/',
  onOpenDetail?: (item: PluginCatalogItem) => void
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } }
  });
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <QueryClientProvider client={queryClient}>
        <AntApp>
          <PluginCatalogSurface tenantId="tenant-a" mode={mode} onOpenDetail={onOpenDetail} />
        </AntApp>
      </QueryClientProvider>
    </MemoryRouter>
  );
}
