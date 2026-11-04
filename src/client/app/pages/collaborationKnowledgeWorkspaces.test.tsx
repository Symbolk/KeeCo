import { App as AntApp, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionPluginCatalogItemView } from '@keeco/shared/api';
import {
  CollaborationAbilityWorkspace,
  CollaborationMaterialWorkspace,
  materialKindOf
} from './collaborationKnowledgeWorkspaces';

vi.mock('@keeco/components/basic', async () => {
  const actual =
    await vi.importActual<typeof import('@keeco/components/basic')>('@keeco/components/basic');
  return { ...actual, useResponsiveDrawerWidth: () => 480 };
});

const catalogItems: ExecutionPluginCatalogItemView[] = [
  {
    id: 'plugin-search',
    contract: 'harness.tool.v1',
    category: 'tool',
    name: '联网检索',
    summary: '查找公开资料',
    providerName: '插件市场',
    icon: 'search',
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    selectable: true,
    removable: true,
    abilities: [{ id: 'search', kind: 'tool' }],
    surfaces: ['link']
  },
  {
    id: 'plugin-memory',
    contract: 'harness.memory.v1',
    category: 'memory',
    name: '会话记忆',
    summary: '读取会话记忆',
    providerName: '记忆中心',
    icon: 'brain',
    availability: 'ready',
    configurationRequired: false,
    configurationStatus: 'not_required',
    selectable: true,
    removable: true,
    abilities: [{ id: 'recall', kind: 'context' }],
    surfaces: []
  }
];

const catalogState = vi.hoisted(() => ({ error: null as Error | null, refetch: vi.fn() }));
vi.mock('@keeco/shared/hooks', () => ({
  useCollaborationPluginCatalog: () => ({
    data: catalogState.error ? undefined : { items: catalogItems },
    isLoading: false,
    error: catalogState.error,
    refetch: catalogState.refetch
  })
}));

afterEach(() => {
  cleanup();
  catalogState.error = null;
  catalogState.refetch.mockClear();
});

it('classifies reused and renamed working documents by their original filename', () => {
  expect(
    materialKindOf({
      id: 'deck',
      kind: 'generated',
      title: '发布演示',
      fileName: 'deck.pptx',
      officeDocumentId: 'doc-1'
    })
  ).toBe('document');
  expect(
    materialKindOf({
      id: 'sheet',
      kind: 'generated',
      title: '预算',
      fileName: 'budget.xlsx',
      officeDocumentId: 'doc-2'
    })
  ).toBe('sheet');
  expect(materialKindOf({ id: 'link', kind: 'citation', title: '参考文献' })).toBe('link');
});

describe('CollaborationMaterialWorkspace', () => {
  it('navigates nested folders with breadcrumbs and searches tags within the folder', () => {
    render(
      <CollaborationMaterialWorkspace
        items={[
          {
            id: 'a',
            kind: 'upload',
            title: '需求.md',
            folderPath: '项目/需求文档',
            tags: ['验收']
          },
          { id: 'b', kind: 'upload', title: '接口.md', folderPath: '技术资料' }
        ]}
        onOpen={vi.fn()}
      />
    );
    fireEvent.doubleClick(screen.getByRole('button', { name: '项目' }));
    fireEvent.doubleClick(screen.getByRole('button', { name: '需求文档' }));
    expect(screen.getByRole('button', { name: '需求.md' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '接口.md' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索资料' }), {
      target: { value: '验收' }
    });
    expect(screen.getByRole('button', { name: '需求.md' })).toBeTruthy();
    expect(
      within(screen.getByRole('navigation', { name: '文件夹路径' })).getByRole('button', {
        name: '项目'
      })
    ).toBeTruthy();
  });
  it('selects on click and opens the actual file on double click without a details drawer', () => {
    const onOpen = vi.fn();
    render(
      <CollaborationMaterialWorkspace
        items={[{ id: 'brief', kind: 'upload', title: 'brief.md' }]}
        onOpen={onOpen}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'brief.md' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '资料详情' })).toBeNull();
    fireEvent.doubleClick(screen.getByRole('button', { name: 'brief.md' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'brief' }));
  });
});

describe('CollaborationAbilityWorkspace', () => {
  it('requires confirmation before disabling a selected capability', async () => {
    const onChange = vi.fn();
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <AntApp>
          <CollaborationAbilityWorkspace
            combination={{ collaborationPluginIds: ['plugin-search'], agentOverrides: [] }}
            agents={[]}
            onCombinationChange={onChange}
          />
        </AntApp>
      </ConfigProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '停用推荐能力 联网检索' }));
    let dialog = await screen.findByRole('dialog', { name: '停用 联网检索？' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '停用推荐能力 联网检索' }));
    dialog = await screen.findByRole('dialog', { name: '停用 联网检索？' });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ collaborationPluginIds: [], agentOverrides: [] })
    );
  });
  it('keeps recommended entries stable when their enabled state changes', () => {
    const props = { agents: [], onCombinationChange: vi.fn() };
    const { rerender } = render(
      <AntApp>
        <CollaborationAbilityWorkspace
          {...props}
          combination={{ collaborationPluginIds: [], agentOverrides: [] }}
        />
      </AntApp>
    );
    expect(screen.getByRole('button', { name: '启用推荐能力 联网检索' })).toBeTruthy();
    rerender(
      <AntApp>
        <CollaborationAbilityWorkspace
          {...props}
          combination={{ collaborationPluginIds: ['plugin-search'], agentOverrides: [] }}
        />
      </AntApp>
    );
    expect(screen.getByRole('button', { name: '停用推荐能力 联网检索' })).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: '推荐能力' })).getAllByRole('link', {
        name: /^查看能力 /
      })
    ).toHaveLength(2);
  });
  it('lists capabilities with shared cards and enables them from the list', () => {
    const onChange = vi.fn();
    render(
      <AntApp>
        <CollaborationAbilityWorkspace
          combination={{ collaborationPluginIds: ['plugin-search'], agentOverrides: [] }}
          agents={[]}
          onCombinationChange={onChange}
        />
      </AntApp>
    );

    expect(screen.getByLabelText('可用能力列表')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: '启用' })[0]);
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-memory', 'plugin-search'],
      agentOverrides: []
    });

    fireEvent.click(
      within(screen.getByLabelText('可用能力列表')).getByRole('link', {
        name: '查看能力 联网检索'
      })
    );
    const detail = screen.getByRole('dialog', { name: '能力详情' });
    expect(within(detail).getByText('查找公开资料')).toBeTruthy();
    expect(within(detail).getByRole('button', { name: '停用' })).toBeTruthy();
  });
});

it('filters recommendations together with the capability catalog', () => {
  render(
    <AntApp>
      <CollaborationAbilityWorkspace
        combination={{ collaborationPluginIds: [], agentOverrides: [] }}
        agents={[]}
        onCombinationChange={vi.fn()}
      />
    </AntApp>
  );
  expect(screen.getByRole('region', { name: '推荐能力' })).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索能力' }), {
    target: { value: '不存在的能力' }
  });
  expect(screen.queryByRole('region', { name: '推荐能力' })).toBeNull();
  expect(screen.getByText('没有符合筛选条件的能力')).toBeTruthy();
});

it('shows failed catalog loading with recovery instead of an empty capability list', () => {
  catalogState.error = new Error('network unavailable');
  render(
    <CollaborationAbilityWorkspace
      combination={{ collaborationPluginIds: [], agentOverrides: [] }}
      agents={[]}
      onCombinationChange={vi.fn()}
    />
  );
  expect(screen.getByRole('alert').textContent).toContain('能力目录加载失败');
  expect(screen.queryByText('还没有可用能力')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(catalogState.refetch).toHaveBeenCalledOnce();
});
