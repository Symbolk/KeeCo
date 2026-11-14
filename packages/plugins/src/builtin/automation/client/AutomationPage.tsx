import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useAgentCatalog } from '@keeco/plugins/builtin/agents/client/hooks/catalog';
import {
  useAutomationRuns,
  useAutomationTask,
  useAutomationTasks,
  useCreateAutomationTask,
  useDeleteAutomationTask,
  useSetAutomationTaskEnabled,
  useUpdateAutomationTask
} from '@keeco/plugins/builtin/automation/client/hooks';
import { CatalogViewControls, QueryState } from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import { UnifiedSearchInput } from '@keeco/components/basic/UnifiedSearchInput';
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
import {
  BellRing,
  CalendarClock,
  FileClock,
  History,
  MessageCircleMore,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { createClientIdempotencyKey } from '@keeco/shared/api/idempotency';
import { automationApi, type AutomationTask as AutomationTaskWire } from './api';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAutomationUIHost } from './host';

import { automationSections, type AutomationSection } from './sections';
import { AutomationEditorModal } from './AutomationEditorModal';
import { AutomationTaskDetail } from './AutomationTaskDetail';
import { AutomationResult } from './AutomationResult';
import './AutomationPage.css';
import {
  formatFrequency,
  fromAutomationRunWire,
  fromAutomationTaskWire,
  toAutomationTaskRequest,
  type AutomationRunRecord,
  type AutomationTaskDraft,
  type AutomationTask
} from './automationTaskModel';
import {
  automationConversationPath,
  automationTaskFromTemplate,
  automationTemplates,
  type AutomationTemplate
} from './automationTemplates';

const { Text, Title } = Typography;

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

const suggestionIcons = {
  'daily-brief': BellRing,
  'weekly-review': FileClock,
  'follow-up-monitor': Search
} as const;

export default function AutomationPage() {
  const { Frame: ResourceExplorer } = useAutomationUIHost();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // 2026-11 自动化设计：/automations/{taskId} 是任务详情页；?id= 仍打开编辑弹窗。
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
  const agentsQuery = useAgentCatalog();
  const tasksQuery = useAutomationTasks();
  const detailQuery = useAutomationTask(automationId);
  const agentNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const agent of agentsQuery.data ?? []) names.set(agent.id, agent.name);
    return names;
  }, [agentsQuery.data]);
  const tasks = useMemo(
    () =>
      (tasksQuery.data ?? []).map((wire) =>
        fromAutomationTaskWire(wire, wire.agentId ? agentNames.get(wire.agentId) : undefined)
      ),
    [agentNames, tasksQuery.data]
  );
  const runsQuery = useAutomationRuns(pathTaskId ?? searchParams.get('taskId') ?? undefined);
  const runs = useMemo<AutomationRunRecord[]>(() => {
    const names = new Map(tasks.map((task) => [task.id, task.name]));
    return (runsQuery.data ?? []).map((run) =>
      fromAutomationRunWire(run, names.get(run.taskId) ?? run.taskId)
    );
  }, [runsQuery.data, tasks]);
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
  const taskPath = (path: string, id?: string) => {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    next.delete('template');
    if (id) next.set('id', id);
    return path + (next.size ? '?' + next.toString() : '');
  };
  const detailPath = (id: string) => '/automations/' + encodeURIComponent(id);
  const [catalogSort, setCatalogSort] = useState<'default' | 'recent' | 'name'>('default');
  const [catalogLayout, setCatalogLayout] = useState<'list' | 'grid'>('list');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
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
          if (!normalizedSearch) return true;
          return [task.name, task.prompt, task.agentName, task.modelId]
            .filter(Boolean)
            .some((value) => value?.toLocaleLowerCase().includes(normalizedSearch));
        })
        .sort((left, right) =>
          catalogSort === 'recent'
            ? right.updatedAt.localeCompare(left.updatedAt) ||
              left.name.localeCompare(right.name, interfaceLocale())
            : catalogSort === 'name'
              ? left.name.localeCompare(right.name, interfaceLocale())
              : 0
        ),
    [catalogSort, filter, normalizedSearch, tasks]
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
    if (detailView) {
      navigate(
        { pathname: '/automations', search: next.size ? '?' + next.toString() : '' },
        { replace: true }
      );
      return;
    }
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

  const enabledCount = tasks.filter((task) => task.enabled).length;
  const pausedCount = tasks.length - enabledCount;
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

  return (
    <ResourceExplorer
      title={interfaceCopy('自动化任务')}
      sidebarTitle={interfaceCopy('自动化')}
      inlineToolbar
      className="automation-page automation-explorer"
      section={view === 'runs' ? 'runs' : filter}
      sections={automationSections.map((item) => ({
        ...item,
        count:
          item.value === 'all'
            ? tasks.length
            : item.value === 'enabled'
              ? enabledCount
              : item.value === 'paused'
                ? pausedCount
                : runs.length
      }))}
      onChange={openSection}
      path={detailView ? (activeTask?.name ?? interfaceCopy('任务详情')) : undefined}
      actions={
        <div className="automation-header-actions">
          {view === 'tasks' && !detailView ? (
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
                icon={<Plus size={16} aria-hidden />}
                aria-haspopup="menu"
                aria-expanded={createMenuOpen}
              >
                {interfaceCopy('创建')}
              </Button>
            </Dropdown>
          ) : null}
        </div>
      }
      footer={
        <span>
          {detailView
            ? runs.length + ' 次运行'
            : view === 'runs'
              ? runs.length + ' 次运行'
              : visibleTasks.length + ' 个任务'}
        </span>
      }
    >
      <main className="automation-shell">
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
        ) : view === 'runs' ? (
          <QueryState
            isLoading={runsQuery.isLoading}
            error={runsQuery.error}
            data={runs}
            isEmpty={() => false}
            onRetry={() => runsQuery.refetch()}
          >
            {(data) => <RunList runs={data} />}
          </QueryState>
        ) : (
          <>
            <div className="automation-explorer-tools">
              <UnifiedSearchInput
                type="search"
                aria-label={interfaceCopy('搜索已安排任务')}
                placeholder={interfaceCopy('搜索已安排任务')}
                value={searchValue}
                onChange={(value) => setSearchValue(value)}
                allowClear
              />
              <CatalogViewControls
                label={interfaceCopy('定时任务目录')}
                sort={catalogSort}
                sortOptions={[
                  { value: 'default', label: interfaceCopy('默认排序') },
                  { value: 'recent', label: interfaceCopy('最近更新') },
                  { value: 'name', label: interfaceCopy('名称排序') }
                ]}
                onSortChange={setCatalogSort}
                layout={catalogLayout}
                onLayoutChange={setCatalogLayout}
              />
            </div>
            <QueryState
              isLoading={tasksQuery.isLoading}
              error={tasksQuery.error}
              data={visibleTasks}
              isEmpty={() => false}
              onRetry={() => tasksQuery.refetch()}
            >
              {() => (
                <TaskList
                  tasks={visibleTasks}
                  layout={catalogLayout}
                  hasTasks={tasks.length > 0}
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

            <SuggestionList
              onSelect={(template) =>
                navigate(automationConversationPath(), {
                  state: { initialPrompt: template.prompt }
                })
              }
            />
          </>
        )}
      </main>

      {editorMode === 'create' ? (
        <AutomationEditorModal
          key={`create-${searchParams.get('template') ?? 'manual'}`}
          open
          mode="create"
          submitError={saveError}
          locked={Boolean(retryDraft)}
          confirmText={retryDraft ? '重试' : undefined}
          onRetry={retryDraft ? () => saveNewTask(retryDraft) : undefined}
          initialValues={automationTaskFromTemplate(searchParams.get('template') ?? undefined)}
          onCancel={() => {
            setRetryDraft(undefined);
            setSaveError('');
            navigate(taskPath('/automations'));
          }}
          onSave={(task) => saveNewTask(retryDraft ?? task)}
        />
      ) : null}
      {editorMode === 'edit' && activeTask ? (
        <AutomationEditorModal
          key={`${activeTask.id}:${activeTask.definitionDigest ?? ''}`}
          open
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
      ) : null}
      {editorMode === 'edit' && !activeTask ? (
        detailQuery.isLoading ? (
          <Modal
            open
            title={interfaceCopy('加载任务')}
            footer={null}
            onCancel={() => navigate(taskPath('/automations'))}
          >
            <QueryState
              isLoading
              error={null}
              isEmpty={() => false}
              data={undefined}
              onRetry={() => detailQuery.refetch()}
            >
              {() => null}
            </QueryState>
          </Modal>
        ) : detailQuery.error && problemCode(detailQuery.error) !== 'automation_task_not_found' ? (
          <Modal
            open
            title={interfaceCopy('任务读取失败')}
            footer={null}
            onCancel={() => navigate(taskPath('/automations'))}
          >
            <QueryState
              isLoading={false}
              error={detailQuery.error}
              isEmpty={() => false}
              data={undefined}
              onRetry={() => detailQuery.refetch()}
            >
              {() => null}
            </QueryState>
          </Modal>
        ) : (
          <AppMissingTaskModal onClose={() => navigate(taskPath('/automations'))} />
        )
      ) : null}
    </ResourceExplorer>
  );
}

function TaskList({
  tasks,
  layout,
  hasTasks,
  changingIds,
  onOpen,
  onRemove,
  onRuns,
  onEnabledChange
}: {
  tasks: AutomationTask[];
  layout: 'list' | 'grid';
  hasTasks: boolean;
  changingIds: Set<string>;
  onOpen: (task: AutomationTask) => void;
  onRemove: (task: AutomationTask) => void;
  onRuns: (task: AutomationTask) => void;
  onEnabledChange: (task: AutomationTask, enabled: boolean) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  if (!tasks.length) {
    return (
      <section className="automation-empty-state" aria-label={interfaceCopy('自动化空状态')}>
        <span className="automation-empty-icon" aria-hidden>
          <CalendarClock size={25} />
        </span>
        <div>
          <strong>
            {hasTasks ? interfaceCopy('没有符合条件的任务') : interfaceCopy('还没有已安排的任务')}
          </strong>
        </div>
      </section>
    );
  }

  return (
    <CatalogLayout layout={layout} surface="outlined" density="comfortable">
      <section
        className="automation-task-list"
        aria-label={interfaceCopy('已安排任务列表')}
        data-layout={layout}
      >
        {tasks.map((task) => (
          <CatalogItem
            key={task.id}
            className="automation-task-row"
            muted={!task.enabled}
            titleActionLabel={`查看 ${task.name}`}
            item={{
              title: task.name,
              description: task.prompt,
              icon: <CalendarClock size={20} />,
              source: task.agentName || (task.agentId ? '已绑定智能体' : '待选择执行智能体'),
              tags: [
                formatFrequency(task.frequency),
                task.modelId === 'auto' ? '沿用智能体模型' : task.modelId
              ],
              status: !task.enabled
                ? '已暂停'
                : task.frequency.kind === 'change'
                  ? task.observation?.status === 'unavailable'
                    ? '来源不可用'
                    : task.observation?.status === 'waiting'
                      ? '等待记忆变化'
                      : '检查来源中'
                  : '已开启',
              meta:
                task.enabled && task.nextDueAt
                  ? '下次执行 ' + dayjs(task.nextDueAt).format('MM-DD HH:mm')
                  : undefined
            }}
            onOpen={() => onOpen(task)}
            actions={
              <>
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
              </>
            }
          />
        ))}
      </section>
    </CatalogLayout>
  );
}

function SuggestionList({ onSelect }: { onSelect: (template: AutomationTemplate) => void }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  return (
    <section className="automation-suggestions" aria-labelledby="automation-suggestions-title">
      <div className="automation-suggestion-heading">
        <div>
          <Title level={2} id="automation-suggestions-title">
            {interfaceCopy('常用模板')}
          </Title>
        </div>
      </div>
      <div className="automation-suggestion-list">
        {automationTemplates.map((template) => {
          const Icon = suggestionIcons[template.id as keyof typeof suggestionIcons] ?? Sparkles;
          return (
            <ControlButton
              htmlType="button"
              className="automation-suggestion-row"
              key={template.id}
              onClick={() => onSelect(template)}
            >
              <span
                className={`automation-suggestion-icon automation-suggestion-icon-${template.tone}`}
                aria-hidden
              >
                <Icon size={18} />
              </span>
              <span className="automation-suggestion-copy">
                <span>
                  <strong>{template.name}</strong>
                  <small>{template.suggestedSchedule}</small>
                </span>
                <Text type="secondary">{template.description}</Text>
              </span>
              <span className="automation-suggestion-action">
                <MessageCircleMore size={15} aria-hidden />
                {interfaceCopy('对话创建')}
              </span>
            </ControlButton>
          );
        })}
      </div>
    </section>
  );
}

function RunList({ runs }: { runs: AutomationRunRecord[] }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const navigate = useNavigate();
  const location = useLocation();
  const [selected, setSelected] = useState<AutomationRunRecord>();
  return (
    <section className="automation-runs" aria-labelledby="automation-runs-title">
      <div className="automation-runs-heading">
        <div>
          <Title level={2} id="automation-runs-title">
            {interfaceCopy('运行记录')}
          </Title>
        </div>
      </div>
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
                  : {
                      pending: '等待执行',
                      running: '执行中',
                      succeeded: '已完成',
                      failed: '失败',
                      skipped: '已跳过'
                    }[run.status]}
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
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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

export { automationConversationPath, formatFrequency, automationTemplates as templates };
export type { AutomationRunRecord, AutomationTask };
