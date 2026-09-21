import { App, Button, Dropdown, Empty, Input, Modal, Switch, Tabs, Tag, Typography } from 'antd';
import {
  BellRing,
  Bot,
  CalendarClock,
  Clock3,
  FileClock,
  History,
  MessageCircleMore,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  useAaasAgents,
  useAutomationRuns,
  useAutomationTasks,
  useCreateAutomationTask,
  useDeleteAutomationTask,
  useSetAutomationTaskEnabled,
  useUpdateAutomationTask
} from '@tlaic/shared/hooks';
import { ProPageContainer } from '@tlaic/shared/ui';
import { AutomationEditorModal } from './AutomationEditorModal';
import { MarketplaceTagFilter } from './MarketplaceTagFilter';
import {
  automationConversationPath,
  automationTaskFromTemplate,
  automationTemplates,
  type AutomationTemplate
} from './automationTemplates';
import {
  formatFrequency,
  fromAutomationRunWire,
  fromAutomationTaskWire,
  toAutomationTaskRequest,
  type AutomationRunRecord,
  type AutomationTask
} from './automationTaskModel';
import './AutomationPage.css';

const { Text, Title } = Typography;

function problemCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const value = error as { body?: { code?: unknown } };
  return typeof value.body?.code === 'string' ? value.body.code : '';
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
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const automationId = searchParams.get('id') ?? undefined;
  const { message, modal } = App.useApp();
  const editorMode = location.pathname.endsWith('/new')
    ? 'create'
    : automationId
      ? 'edit'
      : undefined;
  const agentsQuery = useAaasAgents();
  const tasksQuery = useAutomationTasks();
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
  const runsQuery = useAutomationRuns();
  const runs = useMemo<AutomationRunRecord[]>(() => {
    const names = new Map(tasks.map((task) => [task.id, task.name]));
    return (runsQuery.data ?? []).map((run) =>
      fromAutomationRunWire(run, names.get(run.taskId) ?? run.taskId)
    );
  }, [runsQuery.data, tasks]);
  const createTask = useCreateAutomationTask();
  const updateTask = useUpdateAutomationTask();
  const setTaskEnabled = useSetAutomationTaskEnabled();
  const deleteTask = useDeleteAutomationTask();
  const [view, setView] = useState<AutomationView>(
    searchParams.get('tab') === 'runs' ? 'runs' : 'tasks'
  );
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [searchValue, setSearchValue] = useState('');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const activeTask = automationId ? tasks.find((task) => task.id === automationId) : undefined;
  const normalizedSearch = searchValue.trim().toLocaleLowerCase();
  const visibleTasks = useMemo(
    () =>
      tasks.filter((task) => {
        const matchesFilter =
          filter === 'all' || (filter === 'enabled' ? task.enabled : !task.enabled);
        if (!matchesFilter) return false;
        if (!normalizedSearch) return true;
        return [task.name, task.prompt, task.agentName, task.modelId]
          .filter(Boolean)
          .some((value) => value?.toLocaleLowerCase().includes(normalizedSearch));
      }),
    [filter, normalizedSearch, tasks]
  );

  function openView(nextView: AutomationView) {
    setView(nextView);
    setSearchParams(nextView === 'runs' ? { tab: 'runs' } : {});
  }

  function removeTask(task: AutomationTask) {
    modal.confirm({
      title: '删除自动化任务',
      content: `确认删除“${task.name}”吗？已有运行记录会保留。`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        await deleteTask.mutateAsync(task.id);
        void message.success('自动化任务已删除');
      }
    });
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
            <strong>对话创建</strong>
            <span className="automation-create-option-badge">推荐</span>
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
            <strong>手动创建</strong>
          </span>
        )
      }
    ],
    onClick: ({ key }: { key: string }) => {
      setCreateMenuOpen(false);
      navigate(key === 'manual' ? '/automations/new' : automationConversationPath());
    }
  };

  return (
    <ProPageContainer className="automation-page" scrollable>
      <main className="automation-shell">
        <Tabs
          className="app-page-tabs"
          activeKey={view}
          onChange={(key) => openView(key as AutomationView)}
          items={[
            { key: 'tasks', label: '任务' },
            { key: 'runs', label: '运行记录' }
          ]}
        />
        <header className="automation-page-header">
          <div className="automation-heading-copy">
            <Title level={1}>{view === 'runs' ? '运行记录' : '已安排的任务'}</Title>
          </div>
          <div className="automation-header-actions">
            {view === 'tasks' ? (
              <Dropdown
                menu={createMenu}
                placement="bottomRight"
                trigger={['click']}
                overlayClassName="automation-create-dropdown"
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
                  创建
                </Button>
              </Dropdown>
            ) : null}
          </div>
        </header>

        {view === 'runs' ? (
          <RunList runs={runs} />
        ) : (
          <>
            <Input
              className="automation-search"
              size="large"
              allowClear
              prefix={<Search size={17} aria-hidden />}
              placeholder="搜索已安排任务"
              aria-label="搜索已安排任务"
              value={searchValue}
              onChange={(event) => setSearchValue(event.target.value)}
            />

            <div className="automation-filter-row">
              <MarketplaceTagFilter<TaskFilter>
                ariaLabel="任务状态筛选"
                value={filter}
                onChange={setFilter}
                options={[
                  { label: `全部 ${tasks.length}`, value: 'all' },
                  { label: `已开启 ${enabledCount}`, value: 'enabled' },
                  { label: `已暂停 ${pausedCount}`, value: 'paused' }
                ]}
              />
              <Text type="secondary">显示 {visibleTasks.length} 个任务</Text>
            </div>

            <TaskList
              tasks={visibleTasks}
              hasTasks={tasks.length > 0}
              onEdit={(task) => navigate(`/automations/edit?id=${encodeURIComponent(task.id)}`)}
              onRemove={removeTask}
              onEnabledChange={(task, enabled) => {
                if (enabled && !task.agentId?.trim()) {
                  void message.info('启用前请选择执行智能体');
                  navigate(`/automations/edit?id=${encodeURIComponent(task.id)}`);
                  return;
                }
                // The toggle echoes the row version and definition digest it
                // was rendered from, so a stale view can never flip an
                // edited definition.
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
                  });
              }}
            />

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
          initialValues={automationTaskFromTemplate(searchParams.get('template') ?? undefined)}
          onCancel={() => navigate('/automations')}
          onSave={async (task) => {
            try {
              await createTask.mutateAsync(toAutomationTaskRequest(task));
            } catch (error) {
              void message.error(writeErrorText(error));
              return;
            }
            void message.success('自动化任务已创建');
            navigate('/automations');
          }}
        />
      ) : null}
      {editorMode === 'edit' && activeTask ? (
        <AutomationEditorModal
          key={activeTask.id}
          open
          mode="edit"
          task={activeTask}
          onCancel={() => navigate('/automations')}
          onSave={async (task) => {
            try {
              await updateTask.mutateAsync({
                id: task.id,
                body: toAutomationTaskRequest(task)
              });
            } catch (error) {
              void message.error(writeErrorText(error));
              return;
            }
            void message.success('自动化任务已更新');
            navigate('/automations');
          }}
        />
      ) : null}
      {editorMode === 'edit' && !activeTask ? (
        <AppMissingTaskModal onClose={() => navigate('/automations')} />
      ) : null}
    </ProPageContainer>
  );
}

function TaskList({
  tasks,
  hasTasks,
  onEdit,
  onRemove,
  onEnabledChange
}: {
  tasks: AutomationTask[];
  hasTasks: boolean;
  onEdit: (task: AutomationTask) => void;
  onRemove: (task: AutomationTask) => void;
  onEnabledChange: (task: AutomationTask, enabled: boolean) => void;
}) {
  if (!tasks.length) {
    return (
      <section className="automation-empty-state" aria-label="自动化空状态">
        <span className="automation-empty-icon" aria-hidden>
          <CalendarClock size={25} />
        </span>
        <div>
          <strong>{hasTasks ? '没有符合条件的任务' : '还没有已安排的任务'}</strong>
          <Text type="secondary">
            {hasTasks ? '试试调整搜索或筛选条件。' : '可以从下方建议开始，或手动创建。'}
          </Text>
        </div>
      </section>
    );
  }

  return (
    <section className="automation-task-list" aria-label="已安排任务列表">
      {tasks.map((task) => (
        <article key={task.id} className={`automation-task-row${task.enabled ? '' : ' is-paused'}`}>
          <button
            className="automation-task-open"
            type="button"
            onClick={() => onEdit(task)}
            aria-label={`编辑 ${task.name}`}
          >
            <span className="automation-task-status-icon" aria-hidden>
              <span className="automation-task-status-dot" />
              <CalendarClock size={17} />
            </span>
            <span className="automation-task-copy">
              <span className="automation-task-title-row">
                <strong>{task.name}</strong>
                <Tag variant="filled" color={task.enabled ? 'success' : 'default'}>
                  {task.enabled ? '已开启' : '已暂停'}
                </Tag>
              </span>
              <span className="automation-task-schedule">
                <Clock3 size={13} aria-hidden />
                {formatFrequency(task.frequency)}
              </span>
              <span className="automation-task-description">{task.prompt}</span>
            </span>
          </button>
          <div className="automation-task-meta">
            <span title={task.agentName || task.agentId || '待选择执行智能体'}>
              <Bot size={14} aria-hidden />
              {task.agentName || (task.agentId ? '已绑定智能体' : '待选择执行智能体')}
            </span>
            <span title={task.modelId}>
              <Sparkles size={14} aria-hidden />
              {task.modelId === 'auto' ? '自动模型' : task.modelId}
            </span>
          </div>
          <div className="automation-task-actions">
            <Switch
              size="small"
              checked={task.enabled}
              aria-label={`${task.enabled ? '暂停' : '开启'} ${task.name}`}
              onChange={(enabled) => onEnabledChange(task, enabled)}
            />
            <Button
              type="text"
              icon={<Pencil size={15} />}
              aria-label={`编辑 ${task.name}`}
              onClick={() => onEdit(task)}
            />
            <Button
              type="text"
              danger
              icon={<Trash2 size={15} />}
              aria-label={`删除 ${task.name}`}
              onClick={() => onRemove(task)}
            />
          </div>
        </article>
      ))}
    </section>
  );
}

function SuggestionList({ onSelect }: { onSelect: (template: AutomationTemplate) => void }) {
  return (
    <section className="automation-suggestions" aria-labelledby="automation-suggestions-title">
      <div className="automation-suggestion-heading">
        <div>
          <Text className="automation-eyebrow">建议</Text>
          <Title level={2} id="automation-suggestions-title">
            从一个常用场景开始
          </Title>
        </div>
      </div>
      <div className="automation-suggestion-list">
        {automationTemplates.map((template) => {
          const Icon = suggestionIcons[template.id as keyof typeof suggestionIcons] ?? Sparkles;
          return (
            <button
              type="button"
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
                对话创建
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function RunList({ runs }: { runs: AutomationRunRecord[] }) {
  const navigate = useNavigate();
  return (
    <section className="automation-runs" aria-labelledby="automation-runs-title">
      <div className="automation-runs-heading">
        <div>
          <Text className="automation-eyebrow">执行历史</Text>
          <Title level={2} id="automation-runs-title">
            运行记录
          </Title>
        </div>
        <Text type="secondary">查看每次执行的状态与结果</Text>
      </div>
      {!runs.length ? (
        <div className="automation-runs-empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有运行记录" />
          <Text type="secondary">任务执行后，运行状态和结果会显示在这里。</Text>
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
                {run.status}
              </Tag>
              {run.reason ? <Text type="secondary">{run.reason}</Text> : null}
              {run.sessionId && run.conversationId ? (
                <Button
                  type="link"
                  onClick={() =>
                    navigate(
                      `/agent?sid=${encodeURIComponent(run.sessionId!)}&cid=${encodeURIComponent(run.conversationId!)}`
                    )
                  }
                >
                  查看结果
                </Button>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function AppMissingTaskModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      open
      title="找不到这个自动化任务"
      okText="返回列表"
      cancelButtonProps={{ style: { display: 'none' } }}
      onOk={onClose}
      onCancel={onClose}
    >
      <Text type="secondary">任务可能已被删除，请返回列表后重试。</Text>
    </Modal>
  );
}

export { automationConversationPath, automationTemplates as templates, formatFrequency };
export type { AutomationRunRecord, AutomationTask };
