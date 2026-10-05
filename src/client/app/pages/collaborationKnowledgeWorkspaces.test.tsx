import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecutionPluginCatalogItemView } from '@tlaic/shared/api';
import {
  CollaborationAbilityWorkspace,
  CollaborationMaterialWorkspace,
  materialKindOf
} from './collaborationKnowledgeWorkspaces';

vi.mock('@tlaic/shared/ui', async () => {
  const actual = await vi.importActual<typeof import('@tlaic/shared/ui')>('@tlaic/shared/ui');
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
    name: '协作记忆',
    summary: '读取协作记忆',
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

vi.mock('@tlaic/shared/hooks', () => ({
  useCollaborationPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  })
}));

afterEach(cleanup);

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
  it('filters folders and tags together and displays observed update metadata', () => {
    render(
      <CollaborationMaterialWorkspace
        items={[
          {
            id: 'a',
            kind: 'upload',
            title: '需求.md',
            folderPath: '需求文档',
            tags: ['验收'],
            updatedAt: '2026-09-12T09:24:00Z',
            updatedByName: '李思宇'
          },
          { id: 'b', kind: 'upload', title: '接口.md', folderPath: '技术资料', tags: ['接口'] }
        ]}
        onOpen={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /需求文档\s*1 个文件/ }));
    expect(screen.getByRole('link', { name: '查看资料 需求.md' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '查看资料 接口.md' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索资料' }), {
      target: { value: '验收' }
    });
    expect(
      within(screen.getByRole('link', { name: '查看资料 需求.md' })).getByText(/李思宇/)
    ).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索资料' }), {
      target: { value: '接口' }
    });
    expect(screen.queryByRole('link', { name: '查看资料 需求.md' })).toBeNull();
  });
  it('opens a member-style detail drawer and keeps opening the file as a separate action', () => {
    const onOpen = vi.fn();
    render(
      <CollaborationMaterialWorkspace
        items={[
          {
            id: 'brief',
            kind: 'upload',
            title: 'brief.md',
            mediaType: 'text/markdown',
            sizeBytes: 128,
            summary: '项目背景'
          }
        ]}
        onOpen={onOpen}
      />
    );

    expect(screen.getByLabelText('协作资料列表')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '最近使用' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '查看资料 brief.md' }));
    const detail = screen.getByRole('dialog', { name: '资料详情' });
    expect(within(detail).getByText('项目背景')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '打开资料' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'brief' }));
  });
});

describe('CollaborationAbilityWorkspace', () => {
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

    expect(screen.getByLabelText('协作能力列表')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: '启用' })[0]);
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-memory', 'plugin-search'],
      agentOverrides: []
    });

    fireEvent.click(
      within(screen.getByLabelText('协作能力列表')).getByRole('link', {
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
