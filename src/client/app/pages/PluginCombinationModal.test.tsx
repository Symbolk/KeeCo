import { selectOption } from '../../shared/test/selectOption';
import { App as AntApp, ConfigProvider } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionPluginCatalogItemView } from '@keeco/shared/api';
import { PluginCombinationModal } from './PluginCombinationModal';

const catalogItems: ExecutionPluginCatalogItemView[] = Array.from({ length: 16 }, (_, index) => ({
  id: `plugin-${index + 1}`,
  contract: 'harness.tool.v1',
  category: 'tool',
  name: `插件 ${index + 1}`,
  summary: `用于场景 ${index + 1}`,
  providerName: '插件市场',
  icon: 'search',
  availability: 'ready',
  configurationRequired: false,
  configurationStatus: 'not_required',
  selectable: true,
  removable: true,
  abilities: [
    {
      id: `operation-${index + 1}`,
      kind: 'tool'
    }
  ],
  surfaces: []
}));
let catalogError: Error | null = null;
let catalogLoading = false;
let catalogHookCallCount = 0;

vi.mock('@keeco/shared/hooks', () => {
  const catalogHook = () => {
    catalogHookCallCount += 1;
    return {
      data: { items: catalogItems },
      isLoading: catalogLoading,
      error: catalogError
    };
  };
  return {
    useSessionPluginCatalog: catalogHook
  };
});

const observerCallbacks: IntersectionObserverCallback[] = [];

function stubMarketIntersectionObserver() {
  observerCallbacks.length = 0;
  vi.stubGlobal(
    'IntersectionObserver',
    class IntersectionObserverMock {
      readonly root: Element | Document | null = null;
      readonly rootMargin = '';
      readonly thresholds: readonly number[] = [];
      constructor(callback: IntersectionObserverCallback) {
        observerCallbacks.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
  );
}

function revealNextMarketPage() {
  const callback = observerCallbacks.at(-1);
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
    {} as IntersectionObserver
  );
}

beforeEach(() => {
  catalogError = null;
  catalogLoading = false;
  catalogHookCallCount = 0;
  stubMarketIntersectionObserver();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  catalogItems[1] = {
    ...catalogItems[1],
    name: '插件 2',
    contract: 'harness.tool.v1',
    category: 'tool',
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    configurationSource: undefined,
    selectable: true,
    removable: true,
    statusDetail: undefined
  };
});

it('allows automatic capabilities without requiring a manual plugin selection', () => {
  const changeMode = vi.fn();
  const changePlugins = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <AntApp>
        <PluginCombinationModal
          open
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
          capabilityMode="auto"
          onCapabilityModeChange={changeMode}
          onChange={changePlugins}
          onClose={vi.fn()}
        />
      </AntApp>
    </ConfigProvider>
  );
  const checkbox = screen.getByRole('checkbox', { name: '按需调用可用能力' });
  expect((checkbox as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText('个手动选择，其他能力按需调用')).toBeTruthy();
  fireEvent.click(checkbox);
  expect(changeMode).toHaveBeenCalledWith('manual');
  expect(changePlugins).not.toHaveBeenCalled();
});

it('keeps the automatic-capability notice, catalog, and footer in separate layout rows', () => {
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <AntApp>
        <PluginCombinationModal
          open
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
          capabilityMode="auto"
          onCapabilityModeChange={vi.fn()}
          onChange={vi.fn()}
          onClose={vi.fn()}
        />
      </AntApp>
    </ConfigProvider>
  );
  const body = document.querySelector('.plugin-combination-modal__body')!;
  expect(body.children).toHaveLength(3);
  expect(body.children[0].classList.contains('ant-alert')).toBe(true);
  expect(body.children[1].classList.contains('plugin-combination-directory')).toBe(true);
  expect(body.children[1].querySelector('.plugin-combination-workspace')).toBeTruthy();
  expect(body.children[2].classList.contains('plugin-combination-footer')).toBe(true);
});

it('shows every available plugin in direct collaboration without Agent selection', async () => {
  const office: ExecutionPluginCatalogItemView = {
    ...catalogItems[0],
    id: 'keeco-office',
    pluginKey: 'keeco-office',
    name: 'KeeCo-Office',
    summary: '在 Document 中创建、检查、修改、导出 Office 文档。'
  };
  catalogItems.push(office);
  const onChange = vi.fn();
  try {
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            directCollaboration
            combination={{ collaborationPluginIds: [], agentOverrides: [] }}
            onChange={onChange}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    expect(screen.getByRole('tab', { name: '已安装' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '已装配' })).toBeNull();
    expect(screen.getByRole('tab', { name: '推荐' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '社区发现' })).toBeTruthy();
    expect(screen.getByText('KeeCo-Office')).toBeTruthy();
    expect(screen.getByText('插件 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加' })).toBeNull();
    expect(screen.queryByText('已安装的 Cordis 插件按需接入协作')).toBeNull();
    expect(screen.queryByText(/这里展示当前可用于直接协作/)).toBeNull();
    expect(screen.queryByText('已安装插件由协作运行时按需调用')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索已安装的会话插件' }), {
      target: { value: '没有匹配' }
    });
    expect(screen.getByText('没有找到匹配的已安装插件')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '社区发现' }));
    expect(screen.getByText('社区插件暂未接入')).toBeTruthy();
    expect(screen.queryByText('KeeCo-Office')).toBeNull();
    const callsAtCommunity = catalogHookCallCount;
    fireEvent.click(screen.getByRole('tab', { name: '推荐' }));
    expect(screen.getByText('推荐目录尚未接入')).toBeTruthy();
    expect(catalogHookCallCount).toBe(callsAtCommunity);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    catalogItems.pop();
  }
});

it('uses the shared browse controls for filtering and layout in direct collaboration', () => {
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <AntApp>
        <PluginCombinationModal
          open
          directCollaboration
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
          onChange={vi.fn()}
          onClose={vi.fn()}
        />
      </AntApp>
    </ConfigProvider>
  );
  const filters = within(screen.getByRole('listbox', { name: '已安装的会话插件筛选' }));
  fireEvent.click(filters.getByRole('option', { name: '可配置 0' }));
  expect(screen.getByText('没有找到匹配的已安装插件')).toBeTruthy();
  fireEvent.click(filters.getByRole('option', { name: '全部插件 16' }));
  fireEvent.click(
    within(screen.getByRole('group', { name: '已安装的会话插件展示方式' })).getByRole('button', {
      name: '网格'
    })
  );
  expect(
    document.querySelector('.plugin-combination-native__list')?.getAttribute('data-layout')
  ).toBe('grid');
});

it('does not claim plugins are available when the live catalog projection is absent', () => {
  const previous = [...catalogItems];
  catalogItems.length = 0;
  try {
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            directCollaboration
            combination={{ collaborationPluginIds: [], agentOverrides: [] }}
            onChange={vi.fn()}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    expect(screen.getByText('暂无可用插件')).toBeTruthy();
    expect(screen.queryByText('KeeCo-Office')).toBeNull();
  } finally {
    catalogItems.push(...previous);
  }
});

describe('PluginCombinationModal market', () => {
  it('sorts and switches the shared catalog layout without changing selection', async () => {
    const onChange = vi.fn();
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{ collaborationPluginIds: ['plugin-1'], agentOverrides: [] }}
            onChange={onChange}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    await selectOption(screen.getByRole('combobox', { name: '会话插件目录排序' }), '名称排序');
    const rows = document.querySelectorAll('.plugin-combination-catalog-row');
    expect(rows[0]?.textContent).toContain('插件 1');
    expect(rows[1]?.textContent).toContain('插件 10');
    fireEvent.click(
      within(screen.getByRole('group', { name: '会话插件目录展示方式' })).getByRole('button', {
        name: '网格'
      })
    );
    expect(document.querySelector('.plugin-combination-list')?.getAttribute('data-layout')).toBe(
      'grid'
    );
    expect(onChange).not.toHaveBeenCalled();
  });
  it('filters by the declared contract, combines search and tags, and preserves selections', async () => {
    const original = catalogItems[12];
    catalogItems[12] = { ...original, contract: 'harness.memory.v1', category: 'search' };
    const onChange = vi.fn();
    try {
      render(
        <ConfigProvider theme={{ token: { motion: false } }}>
          <AntApp>
            <PluginCombinationModal
              open
              combination={{ collaborationPluginIds: ['plugin-1'], agentOverrides: [] }}
              onChange={onChange}
              onClose={vi.fn()}
            />
          </AntApp>
        </ConfigProvider>
      );
      const tags = within(screen.getByRole('group', { name: '按合同筛选插件' }));
      fireEvent.click(tags.getByRole('button', { name: '记忆 memory' }));
      expect(screen.getByText('插件 13')).toBeTruthy();
      expect(screen.queryByText('插件 2')).toBeNull();
      expect(screen.queryByText('插件 1')).toBeNull();
      expect(screen.getByRole('option', { name: '已选 1' })).toBeTruthy();
      expect(screen.getByText('找到 1 项')).toBeTruthy();

      const search = screen.getByRole('searchbox', { name: '搜索插件市场' });
      fireEvent.change(search, { target: { value: 'HARNESS.MEMORY.V1' } });
      await waitFor(() => expect(screen.getByText('插件 13')).toBeTruthy());
      fireEvent.change(search, { target: { value: 'tool' } });
      await waitFor(() => expect(screen.getByText('没有找到匹配的插件')).toBeTruthy());
      fireEvent.change(search, { target: { value: '' } });
      fireEvent.click(tags.getByRole('button', { name: '全部' }));
      await waitFor(() => expect(screen.getByText('插件 2')).toBeTruthy());
      expect(screen.queryByText('插件 13')).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      catalogItems[12] = original;
    }
  });

  it.each(['tool', 'HARNESS.TOOL.V1', '工具'])(
    'finds plugins by contract search %s',
    async (keyword) => {
      render(
        <ConfigProvider theme={{ token: { motion: false } }}>
          <AntApp>
            <PluginCombinationModal
              open
              combination={{ collaborationPluginIds: [], agentOverrides: [] }}
              onChange={vi.fn()}
              onClose={vi.fn()}
            />
          </AntApp>
        </ConfigProvider>
      );
      fireEvent.change(screen.getByRole('searchbox', { name: '搜索插件市场' }), {
        target: { value: keyword }
      });
      await waitFor(() => expect(screen.getByText('找到 16 项')).toBeTruthy());
      expect(screen.getByText('插件 1')).toBeTruthy();
    }
  );

  it('combines stale selections into one cleanup action without counting them as normal plugins', () => {
    const onChange = vi.fn();
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{
              collaborationPluginIds: ['plugin-1', 'old-a', 'old-b'],
              agentOverrides: []
            }}
            onChange={onChange}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    expect(screen.getAllByRole('group', { name: '已选插件不可用' })).toHaveLength(1);
    expect(screen.getByText('2 个已选插件已不在目录中')).toBeTruthy();
    expect(screen.getByText('1 项 · 2 项待清理')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除不可用插件' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-1'],
      agentOverrides: []
    });
  });

  it.each(['loading', 'error'])(
    'does not treat a %s catalog as proof that selected plugins disappeared',
    (state) => {
      catalogLoading = state === 'loading';
      catalogError = state === 'error' ? new Error('catalog unavailable') : null;
      const onChange = vi.fn();
      render(
        <ConfigProvider theme={{ token: { motion: false } }}>
          <AntApp>
            <PluginCombinationModal
              open
              combination={{ collaborationPluginIds: ['old-a'], agentOverrides: [] }}
              onChange={onChange}
              onClose={vi.fn()}
            />
          </AntApp>
        </ConfigProvider>
      );
      expect(screen.queryByRole('button', { name: '移除不可用插件' })).toBeNull();
      expect(screen.queryByText('尚未选择插件')).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    }
  );
  it('searches and incrementally loads a unified catalog with inline selection', async () => {
    const onChange = vi.fn();
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{
              collaborationPluginIds: ['plugin-1'],
              agentOverrides: []
            }}
            onChange={onChange}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );

    expect(screen.queryByText('会话共用插件')).toBeNull();
    expect(screen.getByRole('option', { name: '已选 1' })).toBeTruthy();
    expect(screen.getByText('插件 1')).toBeTruthy();
    expect(screen.getByRole('option', { name: '全部插件 16' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /插件市场/ })).toBeNull();
    const search = screen.getByRole('searchbox', { name: '搜索插件市场' });
    expect(screen.getByText('插件 2')).toBeTruthy();
    expect(screen.getByText('插件 10')).toBeTruthy();
    expect(screen.queryByText('插件 11')).toBeNull();
    expect(screen.queryByText('插件 12')).toBeNull();
    expect(screen.queryByRole('navigation', { name: '插件市场分页' })).toBeNull();
    // Negative pagination checks need no accessible-name scan of every catalog row.
    expect(screen.queryByLabelText('下一页')).toBeNull();
    expect(screen.queryByText('下一页')).toBeNull();
    expect(document.querySelector('.plugin-combination-market-sentinel')).toBeTruthy();

    expect(observerCallbacks.length).toBeGreaterThan(0);
    act(() => {
      revealNextMarketPage();
    });
    expect(screen.getByText('插件 12')).toBeTruthy();
    expect(screen.getByText('插件 16')).toBeTruthy();
    expect(document.querySelector('.plugin-combination-market-sentinel')).toBeNull();

    fireEvent.change(search, { target: { value: '插件 9' } });
    await waitFor(() => expect(screen.getByText('插件 9')).toBeTruthy());
    expect(screen.queryByText('插件 8')).toBeNull();
    expect(document.querySelector('.plugin-combination-market-sentinel')).toBeNull();

    const pluginCard = screen.getByText('插件 9').closest('article');
    expect(pluginCard).toBeTruthy();
    fireEvent.click(within(pluginCard!).getByRole('button', { name: /添\s*加/ }));
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-1', 'plugin-9'],
      agentOverrides: []
    });

    fireEvent.change(search, { target: { value: '不存在的插件' } });
    await waitFor(() => expect(screen.getByText('没有找到匹配的插件')).toBeTruthy());
    expect(screen.queryByText('没有更多了')).toBeNull();
    expect(screen.queryByRole('navigation', { name: '插件市场分页' })).toBeNull();
  }, 15_000);

  it('filters to selected plugins and removes one without changing other selections', () => {
    const onChange = vi.fn();
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{ collaborationPluginIds: ['plugin-1', 'plugin-13'], agentOverrides: [] }}
            onChange={onChange}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    fireEvent.click(screen.getByRole('option', { name: '已选 2' }));
    expect(screen.getByText('插件 1')).toBeTruthy();
    expect(screen.getByText('插件 13')).toBeTruthy();
    expect(screen.queryByText('插件 2')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    const row = screen.getByText('插件 13').closest('article')!;
    fireEvent.click(within(row).getByRole('button', { name: '移除', pressed: true }));
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-1'],
      agentOverrides: []
    });
    fireEvent.click(screen.getByRole('option', { name: '全部插件 16' }));
    expect(screen.getByText('插件 2')).toBeTruthy();
    expect(screen.queryByText('插件 13')).toBeNull();
  });

  it('shows a readable category and keeps an unconfigured plugin visible but unselectable', () => {
    catalogItems[1] = {
      ...catalogItems[1],
      name: '联网检索',
      availability: 'unavailable',
      configurationRequired: true,
      configurationStatus: 'unconfigured',
      selectable: false,
      statusDetail: '尚未配置真实搜索 Provider。'
    };
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{ collaborationPluginIds: [], agentOverrides: [] }}
            onChange={vi.fn()}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    const card = screen.getByText('联网检索').closest('article');
    expect(card).toBeTruthy();
    expect(within(card!).getByText('工具')).toBeTruthy();
    expect(within(card!).queryByText(/harness\.tool/)).toBeNull();
    expect(within(card!).getByText('未配置')).toBeTruthy();
    expect(within(card!).getByText('用于场景 2')).toBeTruthy();
    expect(within(card!).getAllByText('未配置')).toHaveLength(1);
    expect(within(card!).queryByText('不可用')).toBeNull();
    expect(within(card!).queryByLabelText('不可用')).toBeNull();
    expect(within(card!).queryByText('添加')).toBeNull();
    expect(within(card!).queryByLabelText('添加')).toBeNull();
    expect(within(card!).getByLabelText('配置插件 联网检索').tagName).toBe('BUTTON');
  });

  it('explains why a personally configured plugin cannot yet be selected', () => {
    catalogItems[1] = {
      ...catalogItems[1],
      availability: 'unavailable',
      configurationRequired: true,
      configurationStatus: 'active',
      configurationSource: 'user',
      selectable: false,
      statusDetail: 'activation_required'
    };
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{ collaborationPluginIds: [], agentOverrides: [] }}
            onChange={vi.fn()}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    const card = screen.getByText('插件 2').closest('article')!;
    expect(within(card).getByText('使用个人配置')).toBeTruthy();
    expect(within(card).getByText('待管理员启用')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: '添加' })).toBeNull();
  });

  it('labels structural plugins as platform-managed without calling them unavailable', () => {
    catalogItems[1] = {
      ...catalogItems[1],
      name: 'ReAct',
      contract: 'harness.orchestrator.v2',
      category: 'orchestrator',
      selectable: false,
      removable: false,
      statusDetail: 'plugin_managed_by_platform'
    };
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <PluginCombinationModal
            open
            combination={{ collaborationPluginIds: [], agentOverrides: [] }}
            onChange={vi.fn()}
            onClose={vi.fn()}
          />
        </AntApp>
      </ConfigProvider>
    );
    const card = screen.getByText('ReAct').closest('article')!;
    expect(within(card).getByText('任务编排')).toBeTruthy();
    expect(within(card).getByText('平台管理')).toBeTruthy();
    expect(within(card).queryByLabelText('不可用')).toBeNull();
    expect(within(card).queryByRole('button', { name: '添加' })).toBeNull();
  });
});
