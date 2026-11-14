import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import {
  useAutomationRuns,
  useAutomationTask,
  useAutomationTasks,
  useCreateAutomationTask,
  useDeleteAutomationTask,
  useSetAutomationTaskEnabled,
  useUpdateAutomationTask
} from '@keeco/plugins/builtin/automation/client/hooks';
import { QueryState, Select } from '@keeco/components/basic';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
import { PrimaryActionButton } from '@keeco/components/basic/Controls';
import {
  App,
  Button,
  Dropdown,
  Empty,
  Modal,
  Switch,
  Tag,
  Typography
} from '@keeco/components/basic';
import dayjs from 'dayjs';
import { ArrowLeft, History, MessageCircleMore, Pencil, Trash2 } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { automationApi, type AutomationTask as AutomationTaskWire } from './api';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import { useAgentCatalog } from '@keeco/plugins/builtin/agents/client/hooks/catalog';

import { automationSections, type AutomationSection } from './sections';
import { AutomationEditorPage } from './AutomationEditorPage';
import { AutomationTaskDetail } from './AutomationTaskDetail';
import { AutomationResult } from './AutomationResult';
import './AutomationPage.css';
import {
  currentTimezone,
  formatScheduleCondition,
  fromAutomationRunWire,
  fromAutomationTaskWire,
  runStatusLabels,
  timezoneLabel,
  toAutomationTaskRequest,
  type AutomationRunRecord,
  type AutomationTaskDraft,
  type AutomationTask,
  type FrequencyKind
} from './automationTaskModel';
import { automationConversationPath, automationTaskFromTemplate } from './automationTemplates';

const { Text } = Typography;

function problemCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const value = error as { body?: { code?: unknown; error?: { code?: unknown } } };
  const code = value.body?.error?.code ?? value.body?.code;
  return typeof code === 'string' ? code : '';
}

function enablementErrorText(error: unknown): string {
  switch (problemCode(error)) {
    case 'automation_definition_conflict':
      return '任务内容已有更新，请刷新后重试';
    case 'automation_schedule_exhausted':
      return '该单次任务的执行时间已过，请编辑任务设置新的时间';
    case 'automation_enable_guard_required':
      return '页面数据已过期，请刷新后重试';
    default:
      return '操作未完成，请稍后重试';
  }
}

function writeErrorText(error: unknown): string {
  switch (problemCode(error)) {
    case 'automation_schedule_exhausted':
      return '执行时间已过，请设置新的时间';
    case 'automation_agent_unavailable':
      return '执行智能体不可用，请检查安装与授权';
    case 'automation_research_scope_changed':
      return '研究来源或工具范围已变化，请重新确认授权';
    case 'automation_definition_conflict':
    case 'automation_version_conflict':
      return '任务已被其他窗口修改，请重新打开后再保存';
    case 'automation_idempotency_conflict':
      return '同名请求已在处理中，请返回列表查看';
    case 'automation_schedule_invalid':
    case 'automation_task_invalid':
      return '任务设置不完整，请检查后重试';
    default:
      return '保存未完成，请稍后重试';
  }
}
type TaskFilter = 'all' | 'enabled' | 'paused';
type AutomationView = 'tasks' | 'runs';
type TriggerFilter = 'all' | FrequencyKind;

const triggerFilterOptions: { value: TriggerFilter; label: string }[] = [
  { value: 'all', label: '全部触发方式' },
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
  { value: 'once', label: '单次' },
  { value: 'change', label: '记忆变化时' }
];

/**
 * 2026-11 自动化设计 01: the 任务 column subtitle shows the latest settled
 * run like「今天 16:00 · 已完成」; a task that never ran falls back to the
 * stored lastRunAt timestamp alone.
 */
function lastRunLabel(
  run: AutomationRunRecord | undefined,
  fallbackAt?: string
): string | undefined {
  const at = run?.scheduledAt ?? fallbackAt;
  if (!at) return undefined;
  const day = dayjs(at);
  const time = day.isSame(dayjs(), 'day')
    ? interfaceCopy('今天 {{v0}}', { v0: day.format('HH:mm') })
    : day.format('M月D日 HH:mm');
  const status = run ? interfaceCopy(runStatusLabels[run.status]) : undefined;
  return status ? `${time} · ${status}` : time;
}

export default function AutomationPage() {
  const tabsId = useId();
  useInterfaceLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // /automations/{taskId} 是任务详情页；?id= 仍打开编辑。
  const pathSegment = location.pathname.match(/^\/automations\/([^/]+)$/)?.[1];
  const pathTaskId =
    pathSegment && !['new', 'edit', 'create'].includes(pathSegment)
      ? decodeURIComponent(pathSegment)
      : undefined;
  const editorId = searchParams.get('id') ?? undefined;
  const automationId = pathTaskId ?? editorId;
  const detailView = Boolean(pathTaskId) && !editorId;
  const { message, modal } = App.useApp();
  const editorMode = location.pathname.endsWith('/new') ? 'create' : editorId ? 'edit' : undefined;
  const tasksQuery = useAutomationTasks();
  const detailQuery = useAutomationTask(automationId);
  const agentsQuery = useAgentCatalog();
  const agentNames = useMemo(
    () => new Map((agentsQuery.data ?? []).map((agent) => [agent.id, agent.name])),
    [agentsQuery.data]
  );
  const tasks = useMemo(
    () =>
      (tasksQuery.data ?? []).map((wire) =>
        fromAutomationTaskWire(wire, agentNames.get(wire.agentId ?? ''))
      ),
    [tasksQuery.data, agentNames]
  );
  const runsQuery = useAutomationRuns(pathTaskId ?? searchParams.get('taskId') ?? undefined);
  const runs = useMemo<AutomationRunRecord[]>(() => {
    const names = new Map(tasks.map((task) => [task.id, task.name]));
    return (runsQuery.data ?? []).map((run) =>
      fromAutomationRunWire(run, names.get(run.taskId) ?? run.taskId)
    );
  }, [runsQuery.data, tasks]);
  /** taskId → latest run, powering the 任务 column subtitle (设计 01). */
  const latestRunByTask = useMemo(() => {
    const latest = new Map<string, AutomationRunRecord>();
    for (const run of runs) {
      const current = latest.get(run.automationId);
      if (!current || dayjs(run.scheduledAt).isAfter(dayjs(current.scheduledAt)))
        latest.set(run.automationId, run);
    }
    return latest;
  }, [runs]);
  const [saveError, setSaveError] = useState('');
  const [retryDraft, setRetryDraft] = useState<AutomationTaskDraft>();
  const [changingIds, setChangingIds] = useState<Set<string>>(() => new Set());
  const changingRef = useRef(new Set<string>());
  const submissionRef = useRef<{ body: string; key: string } | undefined>(undefined);
  const createTask = useCreateAutomationTask();
  const updateTask = useUpdateAutomationTask();
  const setTaskEnabled = useSetAutomationTaskEnabled();
  const deleteTask = useDeleteAutomationTask();
  const view: AutomationView = searchParams.get('tab') === 'runs' ? 'runs' : 'tasks';
  const filter: TaskFilter =
    searchParams.get('filter') === 'enabled'
      ? 'enabled'
      : searchParams.get('filter') === 'paused'
        ? 'paused'
        : 'all';
  const triggerFilter: TriggerFilter = triggerFilterOptions.some(
    (option) => option.value === searchParams.get('trigger')
  )
    ? (searchParams.get('trigger') as TriggerFilter)
    : 'all';
  const searchValue = searchParams.get('q') ?? '';
  const setSearchValue = (q: string) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (q) next.set('q', q);
        else next.delete('q');
        return next;
      },
      { replace: true }
    );
  const setTriggerFilter = (trigger: TriggerFilter) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (trigger === 'all') next.delete('trigger');
        else next.set('trigger', trigger);
        return next;
      },
      { replace: true }
    );
  const taskPath = (path: string, id?: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    next.delete('template');
    if (id) next.set('id', id);
    return path + (next.size ? '?' + next.toString() : '');
  };
  const detailPath = (id: string) => taskPath('/automations/' + encodeURIComponent(id));
  const activeTask = detailQuery.data
    ? fromAutomationTaskWire(detailQuery.data, agentNames.get(detailQuery.data.agentId ?? ''))
    : automationId
      ? tasks.find((task) => task.id === automationId)
      : undefined;
  const normalizedSearch = searchValue.trim().toLocaleLowerCase();
  const visibleTasks = useMemo(
    () =>
      tasks
        .filter((task) => {
          const matchesFilter =
            filter === 'all' || (filter === 'enabled' ? task.enabled : !task.enabled);
          if (!matchesFilter) return false;
          if (triggerFilter !== 'all' && task.frequency.kind !== triggerFilter) return false;
          if (!normalizedSearch) return true;
          return [task.name, task.prompt, task.modelId]
            .filter(Boolean)
            .some((value) => value?.toLocaleLowerCase().includes(normalizedSearch));
        })
        .sort(
          (left, right) =>
            right.updatedAt.localeCompare(left.updatedAt) ||
            left.name.localeCompare(right.name, interfaceLocale())
        ),
    [filter, normalizedSearch, tasks, triggerFilter]
  );

  function openSection(section: AutomationSection) {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    next.delete('tab');
    next.delete('filter');
    next.delete('taskId');
    next.delete('template');
    if (section === 'runs') next.set('tab', 'runs');
    else if (section !== 'all') next.set('filter', section);
    setSearchParams(next, { replace: true });
  }

  function removeTask(task: AutomationTask) {
    modal.confirm({
      title: interfaceCopy('删除自动化任务'),
      content: `确认删除“${task.name}”吗？已有运行记录会保留。`,
      okText: interfaceCopy('删除'),
      okType: 'danger',
      cancelText: interfaceCopy('取消'),
      onOk: async () => {
        try {
          await deleteTask.mutateAsync(
            task.definitionDigest
              ? { id: task.id, expectedDefinitionDigest: task.definitionDigest }
              : task.id
          );
          void message.success('自动化任务已删除');
        } catch (error) {
          void message.error(enablementErrorText(error));
          throw error;
        }
      }
    });
  }

  /** The detail view renders its own confirmation copy before calling this. */
  async function removeTaskDirect(task: AutomationTask) {
    try {
      await deleteTask.mutateAsync(
        task.definitionDigest
          ? { id: task.id, expectedDefinitionDigest: task.definitionDigest }
          : task.id
      );
      void message.success('自动化任务已删除');
      navigate(taskPath('/automations'));
    } catch (error) {
      void message.error(enablementErrorText(error));
    }
  }

  function toggleEnabled(task: AutomationTask, enabled: boolean) {
    if (changingRef.current.has(task.id)) return;
    if (enabled && !task.agentId?.trim()) {
      void message.info('启用前请选择执行智能体');
      navigate(taskPath('/automations/edit', task.id));
      return;
    }
    // The toggle echoes the row version and definition digest it
    // was rendered from, so a stale view can never flip an
    // edited definition.
    changingRef.current.add(task.id);
    setChangingIds(new Set(changingRef.current));
    void setTaskEnabled
      .mutateAsync({
        id: task.id,
        enabled,
        expectedVersion: task.version,
        expectedDefinitionDigest: task.definitionDigest
      })
      .catch((error: unknown) => {
        void message.error(enablementErrorText(error));
        void tasksQuery.refetch();
      })
      .finally(() => {
        changingRef.current.delete(task.id);
        setChangingIds(new Set(changingRef.current));
      });
  }

  async function saveNewTask(task: AutomationTaskDraft) {
    setSaveError('');
    const request = toAutomationTaskRequest(task);
    const body = JSON.stringify(request);
    if (submissionRef.current?.body !== body)
      submissionRef.current = { body, key: createClientIdempotencyKey('automation-create') };
    let created: AutomationTaskWire | undefined;
    try {
      created = await createTask.mutateAsync({
        ...request,
        idempotencyKey: submissionRef.current.key
      });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (!status || status >= 500) {
        try {
          const receipt = await automationApi.findByIdempotencyKey(submissionRef.current.key);
          if (!receipt.task) throw error;
          created = receipt.task;
          await tasksQuery.refetch();
        } catch {
          setRetryDraft(task);
          setSaveError('保存结果尚未确认，请重试查询或返回列表核对。');
          return;
        }
      } else {
        setRetryDraft(undefined);
        setSaveError(writeErrorText(error));
        return;
      }
    }
    submissionRef.current = undefined;
    setRetryDraft(undefined);
    // 2026-11 设计 43-45：创建成功后落到任务详情，展示下次执行与运行入口。
    navigate(created ? detailPath(created.id) : taskPath('/automations'));
  }

  const directory = !detailView && !editorMode;
  const section = view === 'runs' ? 'runs' : filter;
  const createMenu = {
    items: [
      {
        key: 'conversation',
        label: (
          <span className="automation-create-option">
            <span className="automation-create-option-icon is-conversation" aria-hidden>
              <MessageCircleMore size={17} />
            </span>
            <strong>{interfaceCopy('对话创建')}</strong>
          </span>
        )
      },
      {
        key: 'manual',
        label: (
          <span className="automation-create-option">
            <span className="automation-create-option-icon is-manual" aria-hidden>
              <Pencil size={17} />
            </span>
            <strong>{interfaceCopy('手动创建')}</strong>
          </span>
        )
      }
    ],
    onClick: ({ key }: { key: string }) => {
      setCreateMenuOpen(false);
      navigate(key === 'manual' ? taskPath('/automations/new') : automationConversationPath());
    }
  };
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const editorTitle =
    editorMode === 'create' ? interfaceCopy('创建自动化') : interfaceCopy('编辑自动化');

  const title = editorMode
    ? editorTitle
    : detailView
      ? interfaceCopy('任务详情')
      : interfaceCopy('自动化任务');
  const panelId = tabsId + '-panel';

  function clearFilters() {
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    next.delete('trigger');
    setSearchParams(next, { replace: true });
  }

  return (
    <main className="automation-page">
      <WindowToolbar as="header" className="automation-header">
        {detailView && (
          <Button
            icon={<ArrowLeft size={16} />}
            aria-label={interfaceCopy('返回列表')}
            onClick={() => navigate(taskPath('/automations'))}
          />
        )}
        <h1>{title}</h1>
        <div className="automation-header-actions">
          {editorMode ? (
            <Button
              disabled={Boolean(retryDraft)}
              onClick={() => {
                setRetryDraft(undefined);
                setSaveError('');
                navigate(
                  editorMode === 'edit' && activeTask
                    ? detailPath(activeTask.id)
                    : taskPath('/automations')
                );
              }}
            >
              {interfaceCopy('取消')}
            </Button>
          ) : view === 'tasks' && !detailView ? (
            <Dropdown
              menu={createMenu}
              placement="bottomRight"
              trigger={['click']}
              classNames={{ root: 'automation-create-dropdown' }}
              open={createMenuOpen}
              onOpenChange={setCreateMenuOpen}
            >
              <Button
                className="automation-create-button"
                type="primary"
                autoInsertSpace={false}
                aria-haspopup="menu"
                aria-expanded={createMenuOpen}
              >
                {interfaceCopy('创建')}
              </Button>
            </Dropdown>
          ) : null}
        </div>
      </WindowToolbar>
      <div className="automation-shell">
        {directory && (
          <ViewTabs
            id={tabsId}
            panelId={panelId}
            value={section}
            onChange={openSection}
            label={interfaceCopy('自动化任务')}
            items={automationSections.map((item) => ({ key: item.value, label: item.label }))}
          />
        )}
        <section
          role={directory ? 'tabpanel' : undefined}
          aria-labelledby={directory ? tabsId + '-' + section + '-tab' : undefined}
          aria-label={directory ? undefined : interfaceCopy('{{v0}}内容', { v0: title })}
          id={directory ? panelId : undefined}
        >
          {detailView ? (
            activeTask ? (
              <AutomationTaskDetail
                task={activeTask}
                runs={runs}
                runsLoading={runsQuery.isLoading}
                runsError={runsQuery.error}
                runsRetry={() => runsQuery.refetch()}
                changing={changingIds.has(activeTask.id)}
                onEdit={(task) => {
                  setSaveError('');
                  navigate(taskPath('/automations/edit', task.id));
                }}
                onToggleEnabled={(task, enabled) => toggleEnabled(task, enabled)}
                onRemove={(task) => removeTaskDirect(task)}
                onAllRuns={(task) =>
                  navigate('/automations?tab=runs&taskId=' + encodeURIComponent(task.id))
                }
                onEnablementNotice={(text) => void message.info(text)}
              />
            ) : detailQuery.isLoading ? (
              <QueryState
                isLoading
                error={null}
                isEmpty={() => false}
                data={undefined}
                onRetry={() => detailQuery.refetch()}
              >
                {() => null}
              </QueryState>
            ) : detailQuery.error &&
              problemCode(detailQuery.error) !== 'automation_task_not_found' ? (
              <QueryState
                isLoading={false}
                error={detailQuery.error}
                isEmpty={() => false}
                data={undefined}
                onRetry={() => detailQuery.refetch()}
              >
                {() => null}
              </QueryState>
            ) : (
              <AppMissingTaskModal onClose={() => navigate(taskPath('/automations'))} />
            )
          ) : editorMode === 'create' ? (
            // 2026-11 设计 02：创建/编辑从弹窗改为整页表单。
            <AutomationEditorPage
              mode="create"
              submitError={saveError}
              locked={Boolean(retryDraft)}
              pending={createTask.isPending}
              initialValues={automationTaskFromTemplate(searchParams.get('template') ?? undefined)}
              onRetry={retryDraft ? () => saveNewTask(retryDraft) : undefined}
              onCancel={() => {
                setRetryDraft(undefined);
                setSaveError('');
                navigate(taskPath('/automations'));
              }}
              onSave={(task) => saveNewTask(retryDraft ?? task)}
            />
          ) : editorMode === 'edit' ? (
            activeTask ? (
              <AutomationEditorPage
                key={`${activeTask.id}:${activeTask.definitionDigest ?? ''}`}
                mode="edit"
                submitError={saveError}
                task={activeTask}
                onCancel={() => navigate(detailPath(activeTask.id))}
                onSave={async (task) => {
                  try {
                    setSaveError('');
                    await updateTask.mutateAsync({
                      id: activeTask.id,
                      body: toAutomationTaskRequest(task)
                    });
                  } catch (error) {
                    if (problemCode(error) === 'automation_definition_conflict') {
                      // 2026-11 设计 46「编辑 · 载入最新设置」：冲突时拉取最新定义并重挂表单。
                      await detailQuery.refetch();
                      setSaveError('任务已被其他窗口修改，已载入最新设置，请核对后重新保存。');
                    } else {
                      setSaveError(writeErrorText(error));
                    }
                    return;
                  }
                  void message.success('自动化任务已更新');
                  navigate(detailPath(activeTask.id));
                }}
              />
            ) : detailQuery.isLoading ? (
              <QueryState
                isLoading
                error={null}
                isEmpty={() => false}
                data={undefined}
                onRetry={() => detailQuery.refetch()}
              >
                {() => null}
              </QueryState>
            ) : detailQuery.error &&
              problemCode(detailQuery.error) !== 'automation_task_not_found' ? (
              <QueryState
                isLoading={false}
                error={detailQuery.error}
                isEmpty={() => false}
                data={undefined}
                onRetry={() => detailQuery.refetch()}
              >
                {() => null}
              </QueryState>
            ) : (
              <AppMissingTaskModal onClose={() => navigate(taskPath('/automations'))} />
            )
          ) : view === 'runs' ? (
            <QueryState
              isLoading={runsQuery.isLoading}
              error={runsQuery.error}
              data={runsQuery.data ? runs : undefined}
              isEmpty={() => false}
              onRetry={() => runsQuery.refetch()}
            >
              {(data) => <RunList runs={data} />}
            </QueryState>
          ) : (
            <>
              {tasks.length > 0 && (
                <div className="automation-explorer-tools">
                  <UnifiedSearchInput
                    type="search"
                    aria-label={interfaceCopy('搜索任务')}
                    placeholder={interfaceCopy('搜索任务')}
                    value={searchValue}
                    onChange={(value) => setSearchValue(value)}
                    allowClear
                  />
                  <Select
                    aria-label={interfaceCopy('全部触发方式')}
                    variant="borderless"
                    value={triggerFilter}
                    onChange={setTriggerFilter}
                    options={triggerFilterOptions.map((option) => ({
                      value: option.value,
                      label: interfaceCopy(option.label)
                    }))}
                  />
                </div>
              )}
              <QueryState
                isLoading={tasksQuery.isLoading}
                error={tasksQuery.error}
                data={tasksQuery.data ? visibleTasks : undefined}
                isEmpty={(data) => data.length === 0}
                onRetry={() => tasksQuery.refetch()}
                empty={
                  <section
                    className={tasks.length ? 'automation-no-matches' : 'automation-empty-state'}
                    aria-label={interfaceCopy('自动化空状态')}
                  >
                    <h2>
                      {tasks.length
                        ? interfaceCopy('没有符合条件的任务')
                        : interfaceCopy('暂无自动化任务')}
                    </h2>
                    {!tasks.length ? (
                      <PrimaryActionButton onClick={() => navigate(taskPath('/automations/new'))}>
                        {interfaceCopy('创建任务')}
                      </PrimaryActionButton>
                    ) : searchValue || triggerFilter !== 'all' ? (
                      <Button variant="outlined" onClick={clearFilters}>
                        {interfaceCopy('清除筛选')}
                      </Button>
                    ) : (
                      <Button variant="outlined" onClick={() => openSection('all')}>
                        {interfaceCopy('全部任务')}
                      </Button>
                    )}
                  </section>
                }
              >
                {(data) => (
                  <TaskTable
                    tasks={data}
                    latestRunByTask={latestRunByTask}
                    changingIds={changingIds}
                    onOpen={(task) => {
                      setSaveError('');
                      navigate(detailPath(task.id));
                    }}
                    onRuns={(task) =>
                      navigate('/automations?tab=runs&taskId=' + encodeURIComponent(task.id))
                    }
                    onRemove={removeTask}
                    onEnabledChange={toggleEnabled}
                  />
                )}
              </QueryState>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

/**
 * 2026-11 自动化设计 01「全部任务」: a four-column table (任务 / 触发条件 /
 * 下次执行 / 状态) with light row actions, replacing the catalog rows. Rows
 * stay keyboard reachable: the task name opens the detail page.
 */
function TaskTable({
  tasks,
  latestRunByTask,
  changingIds,
  onOpen,
  onRemove,
  onRuns,
  onEnabledChange
}: {
  tasks: AutomationTask[];
  latestRunByTask: Map<string, AutomationRunRecord>;
  changingIds: Set<string>;
  onOpen: (task: AutomationTask) => void;
  onRemove: (task: AutomationTask) => void;
  onRuns: (task: AutomationTask) => void;
  onEnabledChange: (task: AutomationTask, enabled: boolean) => void;
}) {
  useInterfaceLanguage();
  return (
    <section className="automation-task-table" aria-label={interfaceCopy('已安排任务列表')}>
      <table className="automation-task-table-element">
        <thead>
          <tr>
            <th scope="col">{interfaceCopy('任务')}</th>
            <th scope="col">{interfaceCopy('触发条件')}</th>
            <th scope="col">{interfaceCopy('下次执行')}</th>
            <th scope="col">{interfaceCopy('状态')}</th>
            <th scope="col" className="automation-task-table-actions-head">
              {interfaceCopy('操作')}
            </th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const subtitle = lastRunLabel(latestRunByTask.get(task.id), task.lastRunAt);
            return (
              <tr key={task.id} className={task.enabled ? undefined : 'is-paused'}>
                <th scope="row" className="automation-task-table-name">
                  <Button
                    htmlType="button"
                    inline
                    className="automation-task-table-open"
                    aria-label={`查看 ${task.name}`}
                    onClick={() => onOpen(task)}
                  >
                    <strong>{task.name}</strong>
                    {subtitle ? <small>{subtitle}</small> : null}
                  </Button>
                </th>
                <td className="automation-task-trigger">
                  {formatScheduleCondition(task.frequency)}
                </td>
                <td
                  className="automation-task-next"
                  data-unscheduled={
                    (!task.nextDueAt && task.frequency.kind !== 'once') || undefined
                  }
                >
                  <span className="automation-mobile-label">{interfaceCopy('下次执行')} · </span>
                  {task.enabled && task.nextDueAt ? (
                    dayjs(task.nextDueAt).format('YYYY-MM-DD HH:mm')
                  ) : task.frequency.kind === 'once' &&
                    task.frequency.runAt &&
                    dayjs(task.frequency.runAt).isBefore(dayjs()) ? (
                    interfaceCopy('已过期')
                  ) : (
                    <Text type="secondary">—</Text>
                  )}
                </td>
                <td
                  className={
                    task.enabled &&
                    task.frequency.kind === 'change' &&
                    task.observation?.status === 'unavailable'
                      ? 'automation-task-status is-unavailable'
                      : 'automation-task-status'
                  }
                >
                  {!task.enabled
                    ? interfaceCopy('已暂停')
                    : task.frequency.kind === 'change'
                      ? task.observation?.status === 'unavailable'
                        ? interfaceCopy('来源不可用')
                        : task.observation?.status === 'waiting'
                          ? interfaceCopy('等待记忆变化')
                          : interfaceCopy('检查来源中')
                      : interfaceCopy('已开启')}
                </td>
                <td className="automation-task-table-actions">
                  <Button
                    type="text"
                    icon={<History size={15} />}
                    aria-label={'运行记录 ' + task.name}
                    onClick={() => onRuns(task)}
                  />
                  <Switch
                    size="small"
                    loading={changingIds.has(task.id)}
                    checked={task.enabled}
                    aria-label={`${task.enabled ? '暂停' : '开启'} ${task.name}`}
                    onChange={(enabled) => onEnabledChange(task, enabled)}
                  />
                  <Button
                    type="text"
                    danger
                    icon={<Trash2 size={15} />}
                    aria-label={interfaceCopy('删除 {{v0}}', { v0: task.name })}
                    onClick={() => onRemove(task)}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {/* 2026-11 设计 01：列表底部标注系统时区。 */}
      <p className="automation-task-table-footer">
        {interfaceCopy('系统时区 {{v0}}', { v0: timezoneLabel(currentTimezone()) })}
      </p>
    </section>
  );
}

function RunList({ runs }: { runs: AutomationRunRecord[] }) {
  useInterfaceLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const [selected, setSelected] = useState<AutomationRunRecord>();
  return (
    <section className="automation-runs" aria-label={interfaceCopy('运行记录')}>
      {!runs.length ? (
        <div className="automation-runs-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={interfaceCopy('还没有运行记录')}
          />
        </div>
      ) : (
        <div className="automation-run-list">
          {runs.map((run) => (
            <article key={run.id} className="automation-run-row">
              <span className="automation-run-icon" aria-hidden>
                <History size={16} />
              </span>
              <div>
                <strong>{run.automationName}</strong>
                <Text type="secondary">{dayjs(run.scheduledAt).format('YYYY-MM-DD HH:mm')}</Text>
              </div>
              <Tag
                variant="filled"
                color={
                  run.status === 'succeeded' ? 'green' : run.status === 'failed' ? 'red' : 'blue'
                }
              >
                {run.pendingInteraction
                  ? interfaceCopy('待你处理')
                  : interfaceCopy(runStatusLabels[run.status])}
              </Tag>
              {run.reason ? <Text type="secondary">{run.reason}</Text> : null}
              {run.sessionId ? (
                <Button
                  type="link"
                  onClick={() =>
                    navigate(`/session/${encodeURIComponent(run.sessionId!)}`, {
                      state: { sessionReturnTo: location.pathname + location.search }
                    })
                  }
                >
                  {run.pendingInteraction ? interfaceCopy('前往处理') : interfaceCopy('打开会话')}
                </Button>
              ) : run.executionId && run.status === 'succeeded' ? (
                <Button type="link" onClick={() => setSelected(run)}>
                  {interfaceCopy('查看结果')}
                </Button>
              ) : null}
            </article>
          ))}
        </div>
      )}
      {selected?.executionId ? (
        <AutomationResult run={selected} onClose={() => setSelected(undefined)} />
      ) : null}
    </section>
  );
}

function AppMissingTaskModal({ onClose }: { onClose: () => void }) {
  useInterfaceLanguage();
  return (
    <Modal
      open
      title={interfaceCopy('找不到这个自动化任务')}
      okText={interfaceCopy('返回列表')}
      cancelButtonProps={{ style: { display: 'none' } }}
      onOk={onClose}
      onCancel={onClose}
    >
      <Text type="secondary">{interfaceCopy('任务可能已被删除，请返回列表后重试。')}</Text>
    </Modal>
  );
}
