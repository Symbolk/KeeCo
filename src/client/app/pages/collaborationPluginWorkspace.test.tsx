import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationRunView, ExecutionPluginCatalogItemView } from '@keeco/shared/api';
import { CollaborationPluginWorkspace } from './collaborationPluginWorkspace';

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
    surfaces: []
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

vi.mock('@keeco/shared/hooks', () => ({
  useSessionPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  }),
  useCollaborationPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  }),
  useCollaborationPlugins: () => ({
    data: undefined,
    isLoading: false,
    error: null
  }),
  useReviseCollaborationPlugins: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    error: null
  })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/collaboration', () => ({
  useSessionPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  }),
  useCollaborationPluginCatalog: () => ({
    data: { items: catalogItems },
    isLoading: false,
    error: null
  }),
  useCollaborationPlugins: () => ({
    data: undefined,
    isLoading: false,
    error: null
  }),
  useReviseCollaborationPlugins: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    error: null
  })
}));

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class IntersectionObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CollaborationPluginWorkspace', () => {
  it('keeps the current execution available after completion and makes next-run changes explicit', () => {
    const run = {
      collaborationId: 'collaboration-1',
      runId: 'run-1',
      status: 'succeeded',
      strategy: 'supervisor',
      steps: [],
      goal: { id: 'goal-1', title: '插件回放', outcome: '', successCriteria: [] },
      usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
      createdAt: '2026-09-06T00:00:00Z',
      updatedAt: '2026-09-06T00:01:00Z',
      presentation: {
        lifecycle: 'terminal',
        stage: 3,
        label: '已完成',
        detail: '',
        activity: '',
        tone: 'success',
        allowedActions: []
      },
      plugins: { collaborationPluginIds: ['plugin-search'], agentOverrides: [] }
    } as CollaborationRunView;
    const onChange = vi.fn();
    const { rerender } = render(
      <CollaborationPluginWorkspace
        run={run}
        combination={run.plugins!}
        agents={[]}
        onCombinationChange={onChange}
      />
    );
    expect(screen.getByRole('tab', { name: '本轮执行' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(screen.queryByRole('searchbox', { name: '搜索插件市场' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '下一轮搭配' }));
    expect(screen.getByRole('searchbox', { name: '搜索插件市场' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '添加' }));
    expect(onChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-memory', 'plugin-search'],
      agentOverrides: []
    });
    expect(run.plugins!.collaborationPluginIds).toEqual(['plugin-search']);
    rerender(
      <CollaborationPluginWorkspace
        run={{ ...run, runId: 'run-2' }}
        combination={run.plugins!}
        agents={[]}
        onCombinationChange={onChange}
      />
    );
    expect(screen.getByRole('tab', { name: '本轮执行' }).getAttribute('aria-selected')).toBe(
      'true'
    );
  });

  it('keeps a stale selected plugin visible and removable instead of hiding it behind the count', () => {
    const onCombinationChange = vi.fn();
    render(
      <AntApp>
        <CollaborationPluginWorkspace
          combination={{
            collaborationPluginIds: ['plugin-search', 'removed-plugin'],
            agentOverrides: []
          }}
          agents={[]}
          onCombinationChange={onCombinationChange}
        />
      </AntApp>
    );
    expect(screen.getByRole('group', { name: '已选插件不可用' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除不可用插件' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(onCombinationChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-search'],
      agentOverrides: []
    });
  });
  it('shows the catalog inline and opens plugin details in place', () => {
    const onCombinationChange = vi.fn();
    render(
      <AntApp>
        <CollaborationPluginWorkspace
          combination={{ collaborationPluginIds: ['plugin-search'], agentOverrides: [] }}
          agents={[]}
          onCombinationChange={onCombinationChange}
        />
      </AntApp>
    );

    expect(screen.queryByRole('dialog', { name: /当前任务的插件/ })).toBeNull();
    expect(screen.getByRole('region', { name: '会话插件' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '已选 1' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '全部插件 2' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '查看插件 联网检索' }));
    const detail = screen.getByRole('region', { name: '联网检索 · 插件详情' });
    expect(detail).toBeTruthy();
    expect(within(detail).getByRole('button', { name: '返回插件目录' })).toBeTruthy();
    expect(within(detail).getByText('查找公开资料')).toBeTruthy();
    expect(within(detail).getByText('harness.tool.v1')).toBeTruthy();
    expect(within(detail).getByRole('region', { name: '能力与权限' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '返回插件目录' }));
    fireEvent.click(screen.getByRole('button', { name: '添加' }));
    expect(onCombinationChange).toHaveBeenCalledWith({
      collaborationPluginIds: ['plugin-memory', 'plugin-search'],
      agentOverrides: []
    });
    expect(screen.queryByRole('region', { name: '联网检索 · 插件详情' })).toBeNull();
  });
});
