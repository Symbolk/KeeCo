import { renderWithApplicationUI } from '../test/applicationUI';
const render = renderWithApplicationUI(['keeco.automation']);
import { selectOption } from '../../shared/test/selectOption';
import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AutomationPage from './AutomationPage';
import { AutomationEditorModal } from '@keeco/plugins/builtin/automation/client/AutomationEditorModal';
import { fromAutomationTaskWire } from '@keeco/plugins/builtin/automation/client/automationTaskModel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  AutomationEnablementRequest,
  AutomationTask,
  AutomationRun,
  AutomationTaskRequest
} from '@keeco/plugins/builtin/automation/client/api';

// The page reads and writes automation tasks through the platform API. The
// hook module is mocked with an in-memory tenant so the assertions describe
// what the page sent, not how a store happens to be shaped.
const tenant = {
  tasks: [] as AutomationTask[],
  runs: [] as AutomationRun[],
  created: [] as AutomationTaskRequest[],
  updated: [] as { id: string; body: AutomationTaskRequest }[],
  enablement: [] as AutomationEnablementRequest[],
  enablementFailure: undefined as unknown,
  deleted: [] as string[]
};

const refetchTasks = vi.fn();

vi.mock('@keeco/shared/hooks', () => ({
  useAgentCatalog: () => ({
    data: [{ id: 'agent-existing', name: '验收执行智能体', status: 'enabled' }],
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false }),
  useAutomationTask: (id?: string) => ({
    data: tenant.tasks.find((task) => task.id === id),
    isLoading: false,
    error: null,
    refetch: refetchTasks
  }),
  useAutomationTasks: () => ({ data: tenant.tasks, isLoading: false, refetch: refetchTasks }),
  useAutomationRuns: () => ({ data: tenant.runs, isLoading: false }),
  useAgentExecutionResult: (executionId: string) => ({
    data: {
      executionId,
      payload: '{"answer":"来自实际运行的报告"}',
      reports: [
        {
          artifactId: 'report',
          title: '真实 HTML',
          previewUrl: '/api/v1/reports/report/preview',
          downloadUrl: '/api/v1/reports/report/download'
        }
      ]
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useCreateAutomationTask: () => ({
    mutateAsync: async (body: AutomationTaskRequest) => {
      tenant.created.push(body);
      return body;
    }
  }),
  useUpdateAutomationTask: () => ({
    mutateAsync: async (variables: { id: string; body: AutomationTaskRequest }) => {
      tenant.updated.push(variables);
      return variables.body;
    }
  }),
  useSetAutomationTaskEnabled: () => ({
    mutateAsync: async (variables: AutomationEnablementRequest) => {
      // Record the attempt even when it fails so assertions can describe
      // exactly what the page sent.
      tenant.enablement.push(variables);
      if (tenant.enablementFailure !== undefined) {
        throw tenant.enablementFailure;
      }
      return variables;
    }
  }),
  useDeleteAutomationTask: () => ({
    mutateAsync: async (id: string) => {
      tenant.deleted.push(id);
      return { deleted: true, id };
    }
  })
}));
vi.mock('@keeco/plugins/builtin/agents/client/hooks/catalog', () => ({
  useAgentCatalog: () => ({
    data: [{ id: 'agent-existing', name: '验收执行智能体', status: 'enabled' }],
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false }),
  useAutomationTask: (id?: string) => ({
    data: tenant.tasks.find((task) => task.id === id),
    isLoading: false,
    error: null,
    refetch: refetchTasks
  }),
  useAutomationTasks: () => ({ data: tenant.tasks, isLoading: false, refetch: refetchTasks }),
  useAutomationRuns: () => ({ data: tenant.runs, isLoading: false }),
  useAgentExecutionResult: (executionId: string) => ({
    data: {
      executionId,
      payload: '{"answer":"来自实际运行的报告"}',
      reports: [
        {
          artifactId: 'report',
          title: '真实 HTML',
          previewUrl: '/api/v1/reports/report/preview',
          downloadUrl: '/api/v1/reports/report/download'
        }
      ]
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useCreateAutomationTask: () => ({
    mutateAsync: async (body: AutomationTaskRequest) => {
      tenant.created.push(body);
      return body;
    }
  }),
  useUpdateAutomationTask: () => ({
    mutateAsync: async (variables: { id: string; body: AutomationTaskRequest }) => {
      tenant.updated.push(variables);
      return variables.body;
    }
  }),
  useSetAutomationTaskEnabled: () => ({
    mutateAsync: async (variables: AutomationEnablementRequest) => {
      // Record the attempt even when it fails so assertions can describe
      // exactly what the page sent.
      tenant.enablement.push(variables);
      if (tenant.enablementFailure !== undefined) {
        throw tenant.enablementFailure;
      }
      return variables;
    }
  }),
  useDeleteAutomationTask: () => ({
    mutateAsync: async (id: string) => {
      tenant.deleted.push(id);
      return { deleted: true, id };
    }
  })
}));
vi.mock('@keeco/plugins/builtin/sessions/client/hooks/executions', () => ({
  useAgentCatalog: () => ({
    data: [{ id: 'agent-existing', name: '验收执行智能体', status: 'enabled' }],
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false }),
  useAutomationTask: (id?: string) => ({
    data: tenant.tasks.find((task) => task.id === id),
    isLoading: false,
    error: null,
    refetch: refetchTasks
  }),
  useAutomationTasks: () => ({ data: tenant.tasks, isLoading: false, refetch: refetchTasks }),
  useAutomationRuns: () => ({ data: tenant.runs, isLoading: false }),
  useAgentExecutionResult: (executionId: string) => ({
    data: {
      executionId,
      payload: '{"answer":"来自实际运行的报告"}',
      reports: [
        {
          artifactId: 'report',
          title: '真实 HTML',
          previewUrl: '/api/v1/reports/report/preview',
          downloadUrl: '/api/v1/reports/report/download'
        }
      ]
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useCreateAutomationTask: () => ({
    mutateAsync: async (body: AutomationTaskRequest) => {
      tenant.created.push(body);
      return body;
    }
  }),
  useUpdateAutomationTask: () => ({
    mutateAsync: async (variables: { id: string; body: AutomationTaskRequest }) => {
      tenant.updated.push(variables);
      return variables.body;
    }
  }),
  useSetAutomationTaskEnabled: () => ({
    mutateAsync: async (variables: AutomationEnablementRequest) => {
      // Record the attempt even when it fails so assertions can describe
      // exactly what the page sent.
      tenant.enablement.push(variables);
      if (tenant.enablementFailure !== undefined) {
        throw tenant.enablementFailure;
      }
      return variables;
    }
  }),
  useDeleteAutomationTask: () => ({
    mutateAsync: async (id: string) => {
      tenant.deleted.push(id);
      return { deleted: true, id };
    }
  })
}));
vi.mock('@keeco/plugins/builtin/automation/client/hooks', () => ({
  useAgentCatalog: () => ({
    data: [{ id: 'agent-existing', name: '验收执行智能体', status: 'enabled' }],
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false }),
  useAutomationTask: (id?: string) => ({
    data: tenant.tasks.find((task) => task.id === id),
    isLoading: false,
    error: null,
    refetch: refetchTasks
  }),
  useAutomationTasks: () => ({ data: tenant.tasks, isLoading: false, refetch: refetchTasks }),
  useAutomationRuns: () => ({ data: tenant.runs, isLoading: false }),
  useAgentExecutionResult: (executionId: string) => ({
    data: {
      executionId,
      payload: '{"answer":"来自实际运行的报告"}',
      reports: [
        {
          artifactId: 'report',
          title: '真实 HTML',
          previewUrl: '/api/v1/reports/report/preview',
          downloadUrl: '/api/v1/reports/report/download'
        }
      ]
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useCreateAutomationTask: () => ({
    mutateAsync: async (body: AutomationTaskRequest) => {
      tenant.created.push(body);
      return body;
    }
  }),
  useUpdateAutomationTask: () => ({
    mutateAsync: async (variables: { id: string; body: AutomationTaskRequest }) => {
      tenant.updated.push(variables);
      return variables.body;
    }
  }),
  useSetAutomationTaskEnabled: () => ({
    mutateAsync: async (variables: AutomationEnablementRequest) => {
      // Record the attempt even when it fails so assertions can describe
      // exactly what the page sent.
      tenant.enablement.push(variables);
      if (tenant.enablementFailure !== undefined) {
        throw tenant.enablementFailure;
      }
      return variables;
    }
  }),
  useDeleteAutomationTask: () => ({
    mutateAsync: async (id: string) => {
      tenant.deleted.push(id);
      return { deleted: true, id };
    }
  })
}));
vi.mock('@keeco/plugins/builtin/automation/client/api', () => ({
  useAgentCatalog: () => ({
    data: [{ id: 'agent-existing', name: '验收执行智能体', status: 'enabled' }],
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false }),
  useAutomationTask: (id?: string) => ({
    data: tenant.tasks.find((task) => task.id === id),
    isLoading: false,
    error: null,
    refetch: refetchTasks
  }),
  useAutomationTasks: () => ({ data: tenant.tasks, isLoading: false, refetch: refetchTasks }),
  useAutomationRuns: () => ({ data: tenant.runs, isLoading: false }),
  useAgentExecutionResult: (executionId: string) => ({
    data: {
      executionId,
      payload: '{"answer":"来自实际运行的报告"}',
      reports: [
        {
          artifactId: 'report',
          title: '真实 HTML',
          previewUrl: '/api/v1/reports/report/preview',
          downloadUrl: '/api/v1/reports/report/download'
        }
      ]
    },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useCreateAutomationTask: () => ({
    mutateAsync: async (body: AutomationTaskRequest) => {
      tenant.created.push(body);
      return body;
    }
  }),
  useUpdateAutomationTask: () => ({
    mutateAsync: async (variables: { id: string; body: AutomationTaskRequest }) => {
      tenant.updated.push(variables);
      return variables.body;
    }
  }),
  useSetAutomationTaskEnabled: () => ({
    mutateAsync: async (variables: AutomationEnablementRequest) => {
      // Record the attempt even when it fails so assertions can describe
      // exactly what the page sent.
      tenant.enablement.push(variables);
      if (tenant.enablementFailure !== undefined) {
        throw tenant.enablementFailure;
      }
      return variables;
    }
  }),
  useDeleteAutomationTask: () => ({
    mutateAsync: async (id: string) => {
      tenant.deleted.push(id);
      return { deleted: true, id };
    }
  })
}));

function LocationProbe() {
  const location = useLocation();
  const initialPrompt = (location.state as { initialPrompt?: string } | null)?.initialPrompt;
  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
      {initialPrompt ? `|${initialPrompt}` : ''}
    </output>
  );
}

async function renderAutomation(initialEntry = '/automations') {
  const rendered = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AntdApp>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/automations" element={<AutomationPage />} />
            <Route path="/automations/new" element={<AutomationPage />} />
            <Route path="/automations/edit" element={<AutomationPage />} />
            <Route path="/" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
  await waitFor(() => expect(rendered.container.querySelector('.automation-page')).not.toBeNull(), {
    timeout: 5000
  });
  return rendered;
}

function task(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    id: 'automation-daily',
    tenantId: 'tenant-1',
    name: '每日简报',
    prompt: '整理今日工作重点与风险。',
    agentId: 'agent-existing',
    modelId: 'auto',
    permission: 'auto_approve',
    schedule: { kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5], timezone: 'UTC' },
    enabled: true,
    source: 'manual',
    createdAt: '2026-08-23T01:00:00.000Z',
    updatedAt: '2026-08-23T01:00:00.000Z',
    ...overrides
  };
}

describe('AutomationPage interactions', () => {
  beforeEach(() => {
    tenant.tasks = [];
    tenant.runs = [];
    tenant.created = [];
    tenant.updated = [];
    tenant.enablement = [];
    tenant.enablementFailure = undefined;
    tenant.deleted = [];
    refetchTasks.mockClear();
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
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('opens the dedicated conversation page from suggestions', async () => {
    await renderAutomation();
    fireEvent.click(screen.getByRole('button', { name: /每日简报/ }));
    expect(screen.getByTestId('location').textContent).toContain('/?purpose=automation');
    expect(screen.getByTestId('location').textContent).toContain('每日工作简报自动化');
  });

  it('opens a completed native result without inventing a conversation ID', async () => {
    tenant.tasks = [task()];
    tenant.runs = [
      {
        id: 'run',
        tenantId: 'tenant-1',
        taskId: 'automation-daily',
        status: 'succeeded',
        scheduledAt: '2026-10-11T01:00:00Z',
        createdAt: '2026-10-11T01:00:00Z',
        agentExecutionId: 'actual-execution'
      }
    ];
    await renderAutomation('/automations?tab=runs');
    fireEvent.click(screen.getByRole('button', { name: '查看结果' }));
    expect(await screen.findByText('来自实际运行的报告')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('每日简报 · 执行结果');
    expect(screen.getByRole('link', { name: '打开报告：真实 HTML' }).getAttribute('href')).toBe(
      '/api/v1/reports/report/preview'
    );
    expect(screen.getByRole('link', { name: '下载 HTML' }).getAttribute('href')).toBe(
      '/api/v1/reports/report/download'
    );
  });

  it('offers conversation and manual creation from the create menu', async () => {
    const first = await renderAutomation();

    expect(screen.queryByRole('button', { name: '选择创建方式' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    const conversationOption = await screen.findByRole('menuitem', { name: /对话创建/ });
    expect(screen.getByRole('menuitem', { name: /手动创建/ })).toBeTruthy();
    fireEvent.click(conversationOption);
    expect(screen.getByTestId('location').textContent).toBe('/?purpose=automation');

    first.unmount();
    await renderAutomation();
    fireEvent.click(screen.getByRole('button', { name: '创建' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /手动创建/ }));

    expect(await screen.findByRole('dialog', { name: '手动创建自动化' })).toBeTruthy();
  });

  it('creates a task through the platform contract', async () => {
    await renderAutomation('/automations/new');

    expect(screen.getByRole('dialog', { name: '手动创建自动化' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('任务名称'), {
      target: { value: '每日待办摘要' }
    });
    fireEvent.change(screen.getByLabelText('任务描述'), {
      target: { value: '每天整理优先级最高的待办事项。' }
    });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '执行智能体' }));
    fireEvent.click((await screen.findAllByText('验收执行智能体')).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(tenant.created).toHaveLength(1);
    });
    const [created] = tenant.created;
    expect(created.name).toBe('每日待办摘要');
    expect(created.permission).toBe('request_approval');
    expect(created.schedule.kind).toBe('weekly');
    expect(created.schedule.weekdays).toEqual([1, 2, 3, 4, 5]);
    // A recurring schedule is meaningless without the zone it is read in.
    expect(created.schedule.timezone).toBeTruthy();
  });

  it('filters paused tasks and edits an existing task in the same modal', async () => {
    tenant.tasks = [task(), task({ id: 'automation-weekly', name: '每周回顾', enabled: false })];
    await renderAutomation();

    fireEvent.click(screen.getByRole('button', { name: '已暂停' }));
    expect(screen.queryByRole('button', { name: '编辑 每日简报' })).toBeNull();
    expect(screen.getAllByRole('button', { name: '编辑 每周回顾' })).toHaveLength(1);

    fireEvent.click(screen.getAllByRole('button', { name: '编辑 每周回顾' })[0]);
    expect(screen.getByRole('dialog', { name: '编辑自动化' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('任务名称'), {
      target: { value: '周五项目回顾' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(tenant.updated).toHaveLength(1);
    });
    expect(tenant.updated[0].id).toBe('automation-weekly');
    expect(tenant.updated[0].body.name).toBe('周五项目回顾');
    expect(tenant.updated[0].body.schedule).toMatchObject({
      kind: 'weekly',
      time: '09:00',
      timezone: expect.any(String)
    });
  });

  it('sorts scheduled tasks and switches their catalog layout', async () => {
    tenant.tasks = [
      task({ id: 'automation-b', name: 'B任务' }),
      task({ id: 'automation-a', name: 'A任务' })
    ];
    const { container } = await renderAutomation();
    const list = container.querySelector('.automation-task-list');

    expect(list?.getAttribute('data-layout')).toBe('list');
    await selectOption(screen.getByRole('combobox', { name: '定时任务目录排序' }), '名称排序');
    expect(
      Array.from(list?.querySelectorAll('.catalog-item__title') ?? []).map(
        (item) => item.textContent
      )
    ).toEqual(['A任务', 'B任务']);
    fireEvent.click(screen.getByRole('button', { name: '网格' }));
    expect(list?.getAttribute('data-layout')).toBe('grid');
  });

  it('preserves an unbound paused draft when it is edited', async () => {
    tenant.tasks = [
      task({
        id: 'automation-model-only',
        name: '每天教我一句单词',
        prompt: '每天教我一句单词',
        agentId: undefined,
        source: 'conversation',
        enabled: false
      })
    ];
    await renderAutomation('/automations/edit?id=automation-model-only');

    fireEvent.change(screen.getByLabelText('任务名称'), {
      target: { value: '每天教我一句新单词' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(tenant.updated).toHaveLength(1);
    });
    // A paused draft can be completed later without silently assigning an agent.
    expect(tenant.updated[0]).toMatchObject({
      id: 'automation-model-only',
      body: { agentId: undefined, source: 'conversation' }
    });
  });

  it('does not silently rewrite a legacy task without an execution agent', async () => {
    tenant.tasks = [task({ agentId: undefined })];
    await renderAutomation();
    await screen.findAllByText('每日简报');
    expect(tenant.updated).toHaveLength(0);
  });
  it('opens the editor instead of enabling an unbound task', async () => {
    tenant.tasks = [task({ enabled: false, agentId: undefined })];
    await renderAutomation();
    fireEvent.click(screen.getByRole('switch', { name: '开启 每日简报' }));
    expect(await screen.findByRole('dialog', { name: '编辑自动化' })).toBeTruthy();
    expect(tenant.enablement).toHaveLength(0);
  });

  it('explains a stale enablement as a refresh, never a raw error', async () => {
    tenant.tasks = [task({ enabled: false, version: 3, definitionDigest: 'sha256:live' })];
    tenant.enablementFailure = { body: { code: 'automation_definition_conflict' } };
    await renderAutomation('/automations');

    fireEvent.click(screen.getByRole('switch', { name: '开启 每日简报' }));

    // The toggle still echoes the row version and digest it was rendered
    // from; the failure is surfaced in plain language and the list reloads.
    expect(await screen.findByText('任务内容已有更新，请刷新后重试')).toBeTruthy();
    await waitFor(() => {
      expect(tenant.enablement[0]).toMatchObject({
        id: 'automation-daily',
        enabled: true,
        expectedVersion: 3,
        expectedDefinitionDigest: 'sha256:live'
      });
      expect(refetchTasks).toHaveBeenCalled();
    });
  });

  it('pauses a task through the platform contract', async () => {
    tenant.tasks = [task()];
    await renderAutomation();

    fireEvent.click(screen.getByRole('switch', { name: '暂停 每日简报' }));

    await waitFor(() => {
      expect(tenant.enablement).toEqual([{ id: 'automation-daily', enabled: false }]);
    });
  });

  it('keeps the reviewed definition when refreshed data arrives during editing', async () => {
    const save = vi.fn();
    const client = new QueryClient();
    const view = (digest: string) => (
      <QueryClientProvider client={client}>
        <AntdApp>
          <AutomationEditorModal
            open
            mode="edit"
            task={fromAutomationTaskWire(task({ definitionDigest: digest }))}
            onCancel={() => {}}
            onSave={save}
          />
        </AntdApp>
      </QueryClientProvider>
    );
    const rendered = render(view('reviewed'));
    fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: '我的修改' } });
    rendered.rerender(view('changed-elsewhere'));
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ name: '我的修改', definitionDigest: 'reviewed' })
      )
    );
  });

  it('shows a one-shot instant in its saved timezone and preserves that instant', async () => {
    const save = vi.fn();
    const runAt = '2035-01-02T01:00:00.000Z';
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AntdApp>
          <AutomationEditorModal
            open
            mode="edit"
            task={fromAutomationTaskWire(
              task({ schedule: { kind: 'once', runAt, timezone: 'Asia/Shanghai' } })
            )}
            onCancel={() => {}}
            onSave={save}
          />
        </AntdApp>
      </QueryClientProvider>
    );
    expect(
      (screen.getByRole('textbox', { name: '执行日期与时间' }) as HTMLInputElement).value
    ).toBe('2035-01-02 09:00');
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          frequency: expect.objectContaining({ runAt, timezone: 'Asia/Shanghai' })
        })
      )
    );
  });
});
