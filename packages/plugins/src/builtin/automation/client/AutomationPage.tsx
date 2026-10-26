import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { CatalogLayout } from '@keeco/components/advanced/CatalogItem';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import {
  useAgentCatalog,
  useAgentExecutionResult,
  useAutomationRuns,
  useAutomationTasks,
  useCreateAutomationTask,
  useDeleteAutomationTask,
  useSetAutomationTaskEnabled,
  useUpdateAutomationTask
} from '@keeco/shared/hooks';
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
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAutomationUIHost } from './host';

import { automationSections, type AutomationSection } from './sections';
import { AutomationEditorModal } from './AutomationEditorModal';
import './AutomationPage.css';
import {
  formatFrequency,
  fromAutomationRunWire,
  fromAutomationTaskWire,
  toAutomationTaskRequest,
  type AutomationRunRecord,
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
  const { Frame: ResourceExplorer } = useAutomationUIHost();
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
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
  const agentsQuery = useAgentCatalog();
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
  const [catalogSort, setCatalogSort] = useState<'default' | 'recent' | 'name'>('default');
  const [catalogLayout, setCatalogLayout] = useState<'list' | 'grid'>('list');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const activeTask = automationId ? tasks.find((task) => task.id === automationId) : undefined;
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
            <strong>{interfaceCopy('对话创建')}</strong>
            <span className="automation-create-option-badge">{interfaceCopy('推荐')}</span>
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
      actions={
        <div className="automation-header-actions">
          {view === 'tasks' ? (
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
        <span>{view === 'runs' ? runs.length + ' 次运行' : visibleTasks.length + ' 个任务'}</span>
      }
    >
      <main className="automation-shell">
        {view === 'runs' ? (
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
                  onEdit={(task) => navigate(taskPath('/automations/edit', task.id))}
                  onRemove={removeTask}
                  onEnabledChange={(task, enabled) => {
                    if (enabled && !task.agentId?.trim()) {
                      void message.info('启用前请选择执行智能体');
                      navigate(taskPath('/automations/edit', task.id));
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
          initialValues={automationTaskFromTemplate(searchParams.get('template') ?? undefined)}
          onCancel={() => navigate(taskPath('/automations'))}
          onSave={async (task) => {
            try {
              await createTask.mutateAsync(toAutomationTaskRequest(task));
            } catch (error) {
              void message.error(writeErrorText(error));
              return;
            }
            void message.success('自动化任务已创建');
            navigate(taskPath('/automations'));
          }}
        />
      ) : null}
      {editorMode === 'edit' && activeTask ? (
        <AutomationEditorModal
          key={activeTask.id}
          open
          mode="edit"
          task={activeTask}
          onCancel={() => navigate(taskPath('/automations'))}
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
            navigate(taskPath('/automations'));
          }}
        />
      ) : null}
      {editorMode === 'edit' && !activeTask ? (
        <AppMissingTaskModal onClose={() => navigate(taskPath('/automations'))} />
      ) : null}
    </ResourceExplorer>
  );
}

function TaskList({
  tasks,
  layout,
  hasTasks,
  onEdit,
  onRemove,
  onEnabledChange
}: {
  tasks: AutomationTask[];
  layout: 'list' | 'grid';
  hasTasks: boolean;
  onEdit: (task: AutomationTask) => void;
  onRemove: (task: AutomationTask) => void;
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
          <Text type="secondary">
            {hasTasks
              ? interfaceCopy('试试调整搜索或筛选条件。')
              : interfaceCopy('可以从下方建议开始，或手动创建。')}
          </Text>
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
            titleActionLabel={`编辑 ${task.name}`}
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
            onOpen={() => onEdit(task)}
            actions={
              <>
                <Switch
                  size="small"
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
  const [selected, setSelected] = useState<AutomationRunRecord>();
  return (
    <section className="automation-runs" aria-labelledby="automation-runs-title">
      <div className="automation-runs-heading">
        <div>
          <Text className="automation-eyebrow">{interfaceCopy('执行历史')}</Text>
          <Title level={2} id="automation-runs-title">
            {interfaceCopy('运行记录')}
          </Title>
        </div>
        <Text type="secondary">{interfaceCopy('查看每次执行的状态与结果')}</Text>
      </div>
      {!runs.length ? (
        <div className="automation-runs-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={interfaceCopy('还没有运行记录')}
          />
          <Text type="secondary">{interfaceCopy('任务执行后，运行状态和结果会显示在这里。')}</Text>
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
                  onClick={() => navigate(`/session/${encodeURIComponent(run.sessionId!)}`)}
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

function AutomationResult({ run, onClose }: { run: AutomationRunRecord; onClose(): void }) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const result = useAgentExecutionResult(run.executionId);
  return (
    <Modal
      open
      title={interfaceCopy('{{v0}} · 执行结果', { v0: run.automationName })}
      footer={null}
      onCancel={onClose}
    >
      <QueryState
        isLoading={result.isLoading}
        error={result.error}
        data={result.data}
        isEmpty={() => false}
        onRetry={() => void result.refetch()}
      >
        {(data) => {
          let payload: unknown = data.payload;
          if (typeof payload === 'string') {
            try {
              payload = JSON.parse(payload);
            } catch {
              /* Plain text result. */
            }
          }
          const text =
            payload && typeof payload === 'object' && !Array.isArray(payload)
              ? ['answer', 'output', 'content', 'text']
                  .map((key) => (payload as Record<string, unknown>)[key])
                  .find((value) => typeof value === 'string')
              : payload;
          return (
            <div>
              {data.reports?.length ? (
                <ul aria-label={interfaceCopy('已保存的 HTML 报告')}>
                  {data.reports.map((report) => (
                    <li key={report.artifactId}>
                      <a href={report.previewUrl} target="_blank" rel="noopener noreferrer">
                        {interfaceCopy('打开报告：')}
                        {report.title}
                      </a>
                      {' · '}
                      <a href={report.downloadUrl}>{interfaceCopy('下载 HTML')}</a>
                    </li>
                  ))}
                </ul>
              ) : null}
              <AutomationMessageText
                text={typeof text === 'string' ? text : JSON.stringify(payload, null, 2)}
              />
            </div>
          );
        }}
      </QueryState>
    </Modal>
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

function AutomationMessageText({ text }: { text: string }) {
  const { MessageText } = useAutomationUIHost();
  return <MessageText text={text} />;
}
