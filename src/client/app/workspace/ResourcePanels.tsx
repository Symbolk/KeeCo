import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Users,
  Brain,
  LockKeyhole,
  Globe,
  Archive,
  CalendarClock,
  CirclePause,
  History,
  ListTodo
} from 'lucide-react';
import type { KnowledgeBase } from '@tlaic/shared/api';
import { useAuth } from '@tlaic/shared/auth';
import {
  useKnowledgeBases,
  useSelfCoreMemory,
  useAutomationTasks,
  useAutomationRuns
} from '@tlaic/shared/hooks';
import { ResourceExplorer, ExplorerLayoutSwitch, type ExplorerSection } from './ResourceExplorer';
import { ApplicationIcon } from './applications';
import { QueryMessage } from './WorkspacePanelPrimitives';
import { formatFrequency, fromAutomationTaskWire } from '../pages/automationTaskModel';

export const knowledgeSections: ExplorerSection<'self' | 'tenant'>[] = [
  { value: 'self', label: '我的知识库', icon: BookOpen },
  { value: 'tenant', label: '团队知识库', icon: Users }
];
export type MemorySection = 'text' | 'private' | 'team' | 'tenant' | 'archive';
export const memorySections: ExplorerSection<MemorySection>[] = [
  { value: 'text', label: '个人公开记忆', icon: Brain },
  { value: 'private', label: '隐私记忆', icon: LockKeyhole },
  { value: 'team', label: '所属团队记忆', icon: Users },
  { value: 'tenant', label: '全局记忆', icon: Globe },
  { value: 'archive', label: '导入与浏览', icon: Archive }
];
export type AutomationSection = 'all' | 'enabled' | 'paused' | 'runs';
export const automationSections: ExplorerSection<AutomationSection>[] = [
  { value: 'all', label: '全部任务', icon: ListTodo },
  { value: 'enabled', label: '已开启', icon: CalendarClock },
  { value: 'paused', label: '已暂停', icon: CirclePause },
  { value: 'runs', label: '运行记录', icon: History }
];
export const automationSectionHref = (section: AutomationSection) =>
  section === 'runs' ? '/automations?tab=runs' : `/automations?filter=${section}`;
export const memorySectionHref = (section: MemorySection) => `/memory/personal?section=${section}`;

export function KnowledgeEntries({
  items,
  layout,
  onOpen,
  renderAction
}: {
  items: KnowledgeBase[];
  layout: 'grid' | 'list';
  onOpen: (base: KnowledgeBase) => void;
  renderAction?: (base: KnowledgeBase) => React.ReactNode;
}) {
  return (
    <div className="knowledge-entries" data-layout={layout}>
      {items.map((item) => (
        <article className="knowledge-entry" key={item.id}>
          <button className="knowledge-entry-open" type="button" onClick={() => onOpen(item)}>
            <ApplicationIcon index={1} />
            <span className="knowledge-entry-copy">
              <strong>{item.name}</strong>
              <small>
                {item.itemCount} 篇文档{!item.enabled ? ' · 已停用' : ''}
              </small>
            </span>
          </button>
          {renderAction && <div className="knowledge-entry-delete">{renderAction(item)}</div>}
        </article>
      ))}
    </div>
  );
}

export function CompactKnowledgePanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  const signedIn = useAuth().status === 'authenticated';
  const [scope, setScope] = useState<'self' | 'tenant'>('self');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<KnowledgeBase>();
  const query = useKnowledgeBases(scope, { enabled: signedIn, retry: false });
  const href = `/knowledge?scope=${scope}&layout=${layout}${selected ? `&id=${encodeURIComponent(selected.id)}` : ''}`;
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title="知识库"
      section={scope}
      sections={knowledgeSections}
      onChange={(next) => {
        setScope(next);
        setSelected(undefined);
      }}
      path={selected?.name}
      actions={<ExplorerLayoutSwitch value={layout} onChange={setLayout} />}
      footer={
        <>
          <span>{query.data?.length ?? 0} 个知识库</span>
          <Link to={href}>{selected ? '查看文档' : '管理知识库'}</Link>
        </>
      }
    >
      <QueryMessage
        signedIn={signedIn}
        loading={query.isLoading}
        error={query.error}
        retry={query.refetch}
        count={query.data?.length ?? 0}
        empty="把常用资料整理成知识库"
      >
        {selected ? (
          <div className="compact-resource-detail">
            <button onClick={() => setSelected(undefined)}>返回知识库</button>
            <h3>{selected.name}</h3>
            <p>{selected.description || '这个知识库还没有描述。'}</p>
            <small>{selected.itemCount} 篇文档</small>
          </div>
        ) : (
          <KnowledgeEntries items={query.data ?? []} layout={layout} onOpen={setSelected} />
        )}
      </QueryMessage>
    </ResourceExplorer>
  );
}

export function CompactMemoryPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  const signedIn = useAuth().status === 'authenticated';
  const [section, setSection] = useState<MemorySection>('text');
  const query = useSelfCoreMemory({ enabled: signedIn, retry: false });
  const data = query.data;
  const text =
    section === 'text' || section === 'private'
      ? data?.user[section]
      : section === 'team'
        ? data?.teams.map((team) => `${team.label || '团队'}\n${team.text}`).join('\n\n')
        : data?.tenant.text;
  const href = memorySectionHref(section);
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title="记忆"
      section={section}
      sections={memorySections.filter((item) => item.value !== 'archive')}
      onChange={setSection}
      footer={
        <>
          <span>
            {section === 'private'
              ? '仅自己可见'
              : section === 'text'
                ? '在对话中使用'
                : '共享 · 只读'}
          </span>
          <Link to={href}>
            {section === 'text' || section === 'private' ? '编辑记忆' : '查看全部'}
          </Link>
        </>
      }
    >
      <QueryMessage
        signedIn={signedIn}
        loading={query.isLoading}
        error={query.error}
        retry={query.refetch}
        count={text?.trim() ? 1 : 0}
        empty="值得记住的事，留在这里"
      >
        <div className="compact-memory-preview">
          <p>{text}</p>
        </div>
      </QueryMessage>
    </ResourceExplorer>
  );
}

export function CompactAutomationPanel({
  onLocationChange
}: {
  onLocationChange: (href: string) => void;
}) {
  const signedIn = useAuth().status === 'authenticated';
  const [section, setSection] = useState<AutomationSection>('all');
  const [selectedId, setSelectedId] = useState<string>();
  const tasks = useAutomationTasks({ enabled: signedIn, retry: false });
  const runs = useAutomationRuns(undefined, {
    enabled: signedIn && section === 'runs',
    retry: false
  });
  const items = (tasks.data ?? []).filter(
    (task) =>
      section === 'all' ||
      section === 'runs' ||
      (section === 'enabled' ? task.enabled : !task.enabled)
  );
  const selected = items.find((item) => item.id === selectedId);
  const href = selected
    ? `/automations/edit?id=${encodeURIComponent(selected.id)}`
    : automationSectionHref(section);
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  const query = section === 'runs' ? runs : tasks;
  return (
    <ResourceExplorer
      compact
      title="自动化任务"
      section={section}
      sections={automationSections}
      onChange={(next) => {
        setSection(next);
        setSelectedId(undefined);
      }}
      path={selected?.name}
      footer={
        <>
          <span>
            {section === 'runs' ? `${runs.data?.length ?? 0} 次运行` : `${items.length} 个任务`}
          </span>
          <Link to={selected ? href : '/automations/new'}>
            {selected ? '编辑任务' : '新建任务'}
          </Link>
        </>
      }
    >
      <QueryMessage
        signedIn={signedIn}
        loading={query.isLoading}
        error={query.error}
        retry={query.refetch}
        count={section === 'runs' ? (runs.data?.length ?? 0) : items.length}
        empty={
          section === 'runs'
            ? '还没有运行记录'
            : section === 'paused'
              ? '没有暂停的任务'
              : '还没有已安排的任务'
        }
      >
        {section === 'runs' ? (
          <div className="compact-automation-list">
            {(runs.data ?? []).map((run) => (
              <div key={run.id} className="compact-resource-detail">
                <strong>
                  {tasks.data?.find((task) => task.id === run.taskId)?.name || '自动化任务'}
                </strong>
                <p>
                  {
                    {
                      pending: '等待执行',
                      running: '正在执行',
                      succeeded: '已完成',
                      failed: '失败',
                      skipped: '已跳过'
                    }[run.status]
                  }{' '}
                  · {new Date(run.scheduledAt).toLocaleString('zh-CN')}
                </p>
              </div>
            ))}
          </div>
        ) : selected ? (
          <div className="compact-resource-detail">
            <button onClick={() => setSelectedId(undefined)}>返回任务</button>
            <h3>{selected.name}</h3>
            <small>
              {formatFrequency(fromAutomationTaskWire(selected).frequency)} ·{' '}
              {selected.enabled ? '已开启' : '已暂停'}
            </small>
            <p>{selected.prompt}</p>
          </div>
        ) : (
          <div className="compact-automation-list">
            {items.map((task) => (
              <button key={task.id} onClick={() => setSelectedId(task.id)}>
                <ApplicationIcon index={4} />
                <span>
                  <strong>{task.name}</strong>
                  <small>
                    {formatFrequency(fromAutomationTaskWire(task).frequency)} ·{' '}
                    {task.enabled ? '已开启' : '已暂停'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </QueryMessage>
    </ResourceExplorer>
  );
}
