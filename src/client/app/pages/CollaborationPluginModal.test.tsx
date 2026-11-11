import { selectOption } from '../../shared/test/selectOption';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CollaborationPluginCatalogView,
  CollaborationRunView,
  CollaborationRuntimePluginsView
} from '@keeco/shared/api';

const hookState = vi.hoisted(() => ({
  data: undefined as CollaborationRuntimePluginsView | undefined,
  catalog: undefined as CollaborationPluginCatalogView | undefined,
  loading: false,
  error: null as Error | null,
  revise: vi.fn()
}));

vi.mock('@keeco/shared/hooks', () => ({
  useCollaborationPlugins: () => ({
    data: hookState.data,
    error: hookState.error,
    isLoading: hookState.loading
  }),
  useCollaborationPluginCatalog: () => ({
    data: hookState.catalog,
    error: null,
    isLoading: false
  }),
  useReviseCollaborationPlugins: () => ({
    mutateAsync: hookState.revise,
    error: null,
    isPending: false
  })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/collaboration', () => ({
  useCollaborationPlugins: () => ({
    data: hookState.data,
    error: hookState.error,
    isLoading: hookState.loading
  }),
  useCollaborationPluginCatalog: () => ({
    data: hookState.catalog,
    error: null,
    isLoading: false
  }),
  useReviseCollaborationPlugins: () => ({
    mutateAsync: hookState.revise,
    error: null,
    isPending: false
  })
}));

import { CollaborationPluginModal } from './CollaborationPluginModal';

const run = {
  collaborationId: 'collaboration-public',
  runId: 'run-public'
} as CollaborationRunView;

function pluginData(): CollaborationRuntimePluginsView {
  return {
    collaborationId: 'collaboration-public',
    runId: 'run-public',
    preparing: false,
    selectedPluginIds: [],
    groups: [
      {
        stepId: 'step-public',
        agentName: '研究员',
        catalog: {
          revision: 7,
          revisionToken: 'opaque-revision-token',
          canRevise: true,
          items: [
            {
              id: 'search-basic',
              contract: 'harness.tool.v1',
              category: 'tool',
              name: '基础检索',
              summary: '查找公开资料',
              providerName: '插件中心',
              availability: 'ready',
              configurationRequired: false,
              configurationStatus: 'not_required',
              selectable: true,
              removable: true,
              abilities: [{ id: 'search', kind: 'tool', effect: 'read' }],
              surfaces: []
            }
          ],
          availableItems: [
            {
              id: 'search-pro',
              contract: 'harness.tool.v1',
              category: 'tool',
              name: '深度检索',
              summary: '查找并核对资料',
              providerName: '插件中心',
              availability: 'ready',
              configurationRequired: false,
              configurationStatus: 'not_required',
              selectable: true,
              removable: false,
              abilities: [{ id: 'search', kind: 'tool', effect: 'read' }],
              surfaces: []
            },
            {
              id: 'memory-notes',
              contract: 'harness.memory.v1',
              category: 'memory',
              name: '会话记忆',
              summary: '读取会话记忆',
              providerName: '记忆中心',
              availability: 'ready',
              configurationRequired: false,
              configurationStatus: 'not_required',
              selectable: true,
              removable: false,
              abilities: [{ id: 'recall', kind: 'context' }],
              surfaces: []
            }
          ]
        }
      }
    ]
  };
}

describe('CollaborationPluginModal', () => {
  it('shows the current Cordis assembly inside a plain session with no Agent branch', () => {
    hookState.data = {
      collaborationId: 'collaboration-public',
      runId: 'run-public',
      preparing: false,
      selectedPluginIds: [],
      groups: [],
      currentPlugins: [
        {
          id: 'cordis:bundled:memory',
          cordisIdentity: 'cordis:bundled:memory',
          contract: 'cordis.service',
          category: 'runtime',
          name: 'KeeCoMem',
          summary: 'Cordis 记忆插件',
          providerName: 'KeeCo',
          availability: 'ready',
          configurationRequired: false,
          configurationStatus: 'not_required',
          selectable: false,
          removable: false,
          abilities: [],
          surfaces: []
        }
      ]
    };
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);
    expect(screen.getByRole('region', { name: '当前 插件' })).toBeTruthy();
    expect(screen.getByText('KeeCoMem')).toBeTruthy();
    expect(screen.queryByText('暂无可调整的插件')).toBeNull();
    expect(screen.queryByRole('button', { name: '添加' })).toBeNull();
    expect(hookState.revise).not.toHaveBeenCalled();
  });

  it('keeps a completed run catalog readable without offering changes or replacing its metadata', () => {
    hookState.data = pluginData();
    // A later catalog listing must not rewrite the completed run's capability record.
    hookState.catalog = {
      items: [{ ...hookState.data.groups[0]!.catalog.items[0]!, name: '新版检索' }]
    };
    render(
      <CollaborationPluginModal
        open
        run={{
          ...run,
          presentation: {
            lifecycle: 'terminal',
            stage: 3,
            label: '已完成',
            detail: '',
            activity: '',
            tone: 'success',
            allowedActions: []
          }
        }}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('本轮装载的插件')).toBeTruthy();
    expect(screen.queryByText('等待安全节点')).toBeNull();
    expect(screen.queryByRole('button', { name: '移除' })).toBeNull();
    expect(screen.queryByRole('button', { name: '添加' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: '替换基础检索' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看插件 基础检索' }));
    expect(screen.getByRole('region', { name: '基础检索 · 插件详情' })).toBeTruthy();
    expect(screen.getByText('本轮装载的能力')).toBeTruthy();
    expect(screen.queryByText('新版检索')).toBeNull();
    expect(hookState.revise).not.toHaveBeenCalled();
  });

  afterEach(() => {
    cleanup();
    hookState.data = undefined;
    hookState.catalog = undefined;
    hookState.loading = false;
    hookState.error = null;
    hookState.revise.mockReset();
  });

  it('replaces a plugin atomically through public collaboration identities', async () => {
    hookState.data = pluginData();
    hookState.revise.mockResolvedValue({});
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: /当前任务的插件/ });
    expect(dialog).toBeTruthy();
    expect(document.querySelector('.ant-drawer')).toBeNull();
    expect(dialog.textContent).not.toContain('PLUGIN COMPOSITION');
    expect(dialog.textContent).not.toContain('需要什么就插入');
    expect(dialog.textContent).not.toContain('基础运行组件');
    expect(dialog.textContent).not.toContain('替换会一次完成');
    expect(screen.getByText('已装载插件')).toBeTruthy();
    expect(screen.getByText('基础检索')).toBeTruthy();
    expect(screen.getAllByText('深度检索')).toHaveLength(1);
    await selectOption(screen.getByLabelText('替换基础检索'), '深度检索');

    await waitFor(() => {
      expect(hookState.revise).toHaveBeenCalledWith({
        collaborationId: 'collaboration-public',
        runId: 'run-public',
        stepId: 'step-public',
        expectedRevision: 7,
        revisionToken: 'opaque-revision-token',
        attachPluginIds: ['search-pro'],
        detachPluginIds: ['search-basic']
      });
    });
    expect(JSON.stringify(hookState.revise.mock.calls)).not.toContain('agent-execution');
  });

  it('filters visible cards without changing replacement candidates or the selected run', async () => {
    hookState.data = pluginData();
    hookState.revise.mockResolvedValue({});
    const count = vi.fn();
    render(
      <CollaborationPluginModal open run={run} onPluginCountChange={count} onClose={vi.fn()} />
    );

    const range = screen.getByRole('listbox', { name: '本轮插件范围' });
    fireEvent.click(within(range).getByRole('option', { name: '已装载' }));
    expect(screen.getByText('基础检索')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '查看插件 深度检索' })).toBeNull();
    fireEvent.mouseDown(screen.getByLabelText('替换基础检索'));
    expect(
      screen.getByText('深度检索', { selector: '.ant-select-item-option-content' })
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('替换基础检索'), { key: 'Escape', keyCode: 27 });

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索本轮插件' }), {
      target: { value: '查找公开' }
    });
    expect(screen.getByText('基础检索')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索本轮插件' }), {
      target: { value: '不匹配' }
    });
    expect(screen.queryByRole('button', { name: '查看插件 基础检索' })).toBeNull();
    expect(screen.getByText('暂无匹配插件')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索本轮插件' }), {
      target: { value: '' }
    });
    fireEvent.click(within(range).getByRole('option', { name: '可添加' }));
    expect(screen.queryByRole('button', { name: '查看插件 基础检索' })).toBeNull();
    expect(screen.getByRole('button', { name: '查看插件 深度检索' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(
      screen
        .getByRole('button', { name: '查看插件 深度检索' })
        .closest('[data-layout]')
        ?.getAttribute('data-layout')
    ).toBe('grid');
    await waitFor(() => expect(count).toHaveBeenCalledWith(1));
    expect(hookState.revise).not.toHaveBeenCalled();
  });

  it('shows the recorded selection when an active run becomes terminal', () => {
    hookState.data = pluginData();
    const { rerender } = render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);
    fireEvent.click(
      within(screen.getByRole('listbox', { name: '本轮插件范围' })).getByRole('option', {
        name: '可添加'
      })
    );
    expect(screen.queryByRole('button', { name: '查看插件 基础检索' })).toBeNull();

    rerender(
      <CollaborationPluginModal
        open
        run={{
          ...run,
          presentation: { lifecycle: 'terminal' } as CollaborationRunView['presentation']
        }}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: '查看插件 基础检索' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '可添加' })).toBeNull();
  });

  it('offers direct add and remove actions while the step is revisable', async () => {
    hookState.data = pluginData();
    hookState.revise.mockResolvedValue({});
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    expect(hookState.revise).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    await waitFor(() =>
      expect(hookState.revise).toHaveBeenLastCalledWith(
        expect.objectContaining({
          attachPluginIds: [],
          detachPluginIds: ['search-basic']
        })
      )
    );

    fireEvent.click(screen.getAllByRole('button', { name: '添加' })[0]);
    await waitFor(() =>
      expect(hookState.revise).toHaveBeenLastCalledWith(
        expect.objectContaining({
          attachPluginIds: ['search-pro'],
          detachPluginIds: []
        })
      )
    );
  });

  it('restores the previous plugin selection using the new revision token', async () => {
    hookState.data = pluginData();
    hookState.revise.mockImplementation(async () => {
      if (hookState.revise.mock.calls.length === 1) {
        const group = {
          ...hookState.data!.groups[0]!,
          catalog: {
            ...hookState.data!.groups[0]!.catalog,
            revision: 8,
            revisionToken: 'next-revision-token'
          }
        };
        hookState.data = { ...hookState.data!, groups: [group] };
        return { collaborationId: run.collaborationId, runId: run.runId, group };
      }
      return {
        collaborationId: run.collaborationId,
        runId: run.runId,
        group: hookState.data!.groups[0]!
      };
    });
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);
    await selectOption(screen.getByLabelText('替换基础检索'), '深度检索');
    const restore = await screen.findByRole('button', { name: '恢复上一个组合' });
    fireEvent.click(restore);
    await waitFor(() => expect(hookState.revise).toHaveBeenCalledTimes(2));
    expect(hookState.revise).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedRevision: 8,
        revisionToken: 'next-revision-token',
        attachPluginIds: ['search-basic'],
        detachPluginIds: ['search-pro']
      })
    );
  });

  it('uses a compact empty state without explanatory copy', () => {
    hookState.data = {
      collaborationId: 'collaboration-public',
      runId: 'run-public',
      preparing: false,
      selectedPluginIds: [],
      groups: []
    };

    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: /当前任务的插件/ });
    expect(screen.getByText('暂无可调整的插件')).toBeTruthy();
    expect(screen.getByRole('button', { name: /完\s*成/ })).toBeTruthy();
    expect(dialog.textContent).not.toContain('直接回答');
    expect(dialog.textContent).not.toContain('调用过程');
  });

  it('shows the server-sealed orchestrator before execution steps are ready', async () => {
    hookState.data = {
      collaborationId: 'collaboration-public',
      runId: 'run-public',
      preparing: true,
      selectedPluginIds: ['examples.debate-judge-ruby.debate-judge'],
      groups: []
    };
    hookState.catalog = {
      items: [
        {
          id: 'examples.debate-judge-ruby.debate-judge',
          contract: 'harness.orchestrator.v1',
          category: 'orchestrator',
          name: '辩论裁决编排',
          summary: '提案、批评、裁决三阶段模型协作。',
          providerName: 'TongminLAIC',
          availability: 'ready',
          configurationRequired: true,
          configurationStatus: 'configured',
          selectable: true,
          removable: false,
          abilities: [],
          surfaces: []
        }
      ]
    };
    const count = vi.fn();
    render(
      <CollaborationPluginModal open run={run} onPluginCountChange={count} onClose={vi.fn()} />
    );

    expect(screen.getByText('辩论裁决编排')).toBeTruthy();
    expect(screen.getByText('任务编排')).toBeTruthy();
    expect(screen.getByText(/本轮固定/)).toBeTruthy();
    expect(screen.queryByText('正在加载插件…')).toBeNull();
    expect(screen.queryByText('暂无可调整的插件')).toBeNull();
    await waitFor(() => expect(count).toHaveBeenCalledWith(1));
  });

  it('keeps the preparation state distinct from an empty plugin result', () => {
    hookState.data = {
      collaborationId: 'collaboration-public',
      runId: 'run-public',
      preparing: true,
      selectedPluginIds: [],
      groups: []
    };

    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);

    expect(screen.getByText('正在准备编排…')).toBeTruthy();
    expect(screen.queryByText('暂无可调整的插件')).toBeNull();
  });

  it('shows selected tools while the host handles a task before any agent steps exist', () => {
    const tool = pluginData().groups[0]!.catalog.items[0]!;
    hookState.data = {
      collaborationId: 'collaboration-public',
      runId: 'run-public',
      preparing: false,
      selectedPluginIds: [tool.id],
      groups: []
    };
    hookState.catalog = { items: [tool] };
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);
    const selection = screen.getByRole('region', { name: '本轮选择的插件' });
    expect(within(selection).getByText(tool.name)).toBeTruthy();
    expect(screen.queryByText('暂无可调整的插件')).toBeNull();
    expect(screen.queryByText('本轮装载的插件')).toBeNull();
    expect(within(selection).queryByRole('button', { name: '移除' })).toBeNull();
  });

  it('lets the user configure one collaborating agent at a time', async () => {
    const data = pluginData();
    data.groups.push({
      stepId: 'step-verifier',
      agentName: '事实核验员',
      catalog: {
        revision: 3,
        revisionToken: 'verifier-token',
        canRevise: false,
        items: [],
        availableItems: [
          {
            id: 'fact-check',
            contract: 'harness.tool.v1',
            category: 'tool',
            name: '事实核验',
            summary: '交叉检查来源与陈述',
            providerName: '平台插件',
            availability: 'ready',
            configurationRequired: false,
            configurationStatus: 'not_required',
            selectable: true,
            removable: false,
            abilities: [{ id: 'verify_claim', kind: 'tool', effect: 'external' }],
            surfaces: []
          }
        ]
      }
    });
    hookState.data = data;
    render(<CollaborationPluginModal open run={run} onClose={vi.fn()} />);

    expect(screen.queryByText('事实核验')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /事实核验员/ }));
    expect(await screen.findByText('事实核验')).toBeTruthy();
    expect(screen.getByText(/等待安全节点/)).toBeTruthy();
    expect(screen.queryByText('基础检索')).toBeNull();
  });
});
