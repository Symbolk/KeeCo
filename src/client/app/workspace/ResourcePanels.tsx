import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useQuery } from '@tanstack/react-query';
import { scopedMemoryApi } from '../../shared/api/scopedMemory';
import { scopedMemorySections } from '../pages/memory/MemoryPage';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Users, CalendarClock, CirclePause, History, ListTodo } from 'lucide-react';
import type { KnowledgeBase } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { useKnowledgeBases, useAutomationTasks, useAutomationRuns } from '@keeco/shared/hooks';
import { ResourceExplorer, ExplorerLayoutSwitch, type ExplorerSection } from './ResourceExplorer';
import { ApplicationIcon } from './applications';
import { QueryMessage } from './WorkspacePanelPrimitives';
import { formatFrequency, fromAutomationTaskWire } from '../pages/automationTaskModel';

export const knowledgeSections: ExplorerSection<'self' | 'tenant'>[] = [
  {
    value: 'self',
    get label() {
      return interfaceCopy('我的知识库');
    },
    icon: BookOpen
  },
  {
    value: 'tenant',
    get label() {
      return interfaceCopy('团队知识库');
    },
    icon: Users
  }
];
export type MemorySection = 'global' | 'team' | 'personal' | 'agent' | 'project';
export const memorySections = scopedMemorySections;
export type AutomationSection = 'all' | 'enabled' | 'paused' | 'runs';
export const automationSections: ExplorerSection<AutomationSection>[] = [
  {
    value: 'all',
    get label() {
      return interfaceCopy('全部任务');
    },
    icon: ListTodo
  },
  {
    value: 'enabled',
    get label() {
      return interfaceCopy('已开启');
    },
    icon: CalendarClock
  },
  {
    value: 'paused',
    get label() {
      return interfaceCopy('已暂停');
    },
    icon: CirclePause
  },
  {
    value: 'runs',
    get label() {
      return interfaceCopy('运行记录');
    },
    icon: History
  }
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
  useInterfaceLanguage();
  return (
    <div className="knowledge-entries" data-layout={layout}>
      {items.map((item) => (
        <article className="knowledge-entry" key={item.id}>
          <ControlButton
            className="knowledge-entry-open"
            htmlType="button"
            onClick={() => onOpen(item)}
          >
            <ApplicationIcon index={1} />
            <span className="knowledge-entry-copy">
              <strong>{item.name}</strong>
              <small>
                {item.itemCount} {interfaceCopy(' 篇文档')}
                {!item.enabled ? interfaceCopy(' · 已停用') : ''}
              </small>
            </span>
          </ControlButton>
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
  useInterfaceLanguage();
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
      title={interfaceCopy('知识库')}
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
          <span>
            {query.data?.length ?? 0} {interfaceCopy(' 个知识库')}
          </span>
          <Link to={href}>
            {selected ? interfaceCopy('查看文档') : interfaceCopy('管理知识库')}
          </Link>
        </>
      }
    >
      <QueryMessage
        signedIn={signedIn}
        loading={query.isLoading}
        error={query.error}
        retry={query.refetch}
        count={query.data?.length ?? 0}
        empty={interfaceCopy('把常用资料整理成知识库')}
      >
        {selected ? (
          <div className="compact-resource-detail">
            <ControlButton onClick={() => setSelected(undefined)}>
              {interfaceCopy('返回知识库')}
            </ControlButton>
            <h3>{selected.name}</h3>
            <p>{selected.description || interfaceCopy('这个知识库还没有描述。')}</p>
            <small>
              {selected.itemCount} {interfaceCopy(' 篇文档')}
            </small>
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
  useInterfaceLanguage();
  const signedIn = useAuth().status === 'authenticated';
  const [section, setSection] = useState<'global' | 'team' | 'personal' | 'agent' | 'project'>(
    'personal'
  );
  const scopes = useQuery({
    queryKey: ['memory-scopes'],
    queryFn: scopedMemoryApi.scopes,
    enabled: signedIn
  });
  const scope = scopes.data?.find((item) => item.kind === section);
  const records = useQuery({
    queryKey: ['memory-document', section, scope?.id],
    queryFn: () => scopedMemoryApi.read(scope!),
    enabled: signedIn && Boolean(scope)
  });
  const href = '/memory/personal?section=' + section;
  useEffect(() => onLocationChange(href), [href, onLocationChange]);
  return (
    <ResourceExplorer
      compact
      title={interfaceCopy('记忆')}
      section={section}
      sections={scopedMemorySections}
      onChange={setSection}
      footer={<Link to={href}>{interfaceCopy('管理记忆')}</Link>}
    >
      <QueryMessage
        signedIn={signedIn}
        loading={scopes.isLoading || records.isFetching}
        error={scopes.error ?? records.error}
        retry={() => {
          void scopes.refetch();
          void records.refetch();
        }}
        count={records.data?.memory.text ? 1 : 0}
        empty={interfaceCopy('值得记住的事，留在这里')}
      >
        <div className="compact-memory-preview">
          <p style={{ whiteSpace: 'pre-wrap' }}>{records.data?.memory.text}</p>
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
  useInterfaceLanguage();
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
      title={interfaceCopy('自动化任务')}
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
            {section === 'runs'
              ? interfaceCopy('{{v0}} 次运行', { v0: runs.data?.length ?? 0 })
              : interfaceCopy('{{v0}} 个任务', { v0: items.length })}
          </span>
          <Link to={selected ? href : '/automations/new'}>
            {selected ? interfaceCopy('编辑任务') : interfaceCopy('新建任务')}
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
            ? interfaceCopy('还没有运行记录')
            : section === 'paused'
              ? interfaceCopy('没有暂停的任务')
              : interfaceCopy('还没有已安排的任务')
        }
      >
        {section === 'runs' ? (
          <div className="compact-automation-list">
            {(runs.data ?? []).map((run) => (
              <div key={run.id} className="compact-resource-detail">
                <strong>
                  {tasks.data?.find((task) => task.id === run.taskId)?.name ||
                    interfaceCopy('自动化任务')}
                </strong>
                <p>
                  {
                    {
                      pending: interfaceCopy('等待执行'),
                      running: interfaceCopy('正在执行'),
                      succeeded: interfaceCopy('已完成'),
                      failed: interfaceCopy('失败'),
                      skipped: interfaceCopy('已跳过')
                    }[run.status]
                  }{' '}
                  · {new Date(run.scheduledAt).toLocaleString(interfaceLocale())}
                </p>
              </div>
            ))}
          </div>
        ) : selected ? (
          <div className="compact-resource-detail">
            <ControlButton onClick={() => setSelectedId(undefined)}>
              {interfaceCopy('返回任务')}
            </ControlButton>
            <h3>{selected.name}</h3>
            <small>
              {formatFrequency(fromAutomationTaskWire(selected).frequency)} ·{' '}
              {selected.enabled ? interfaceCopy('已开启') : interfaceCopy('已暂停')}
            </small>
            <p>{selected.prompt}</p>
          </div>
        ) : (
          <div className="compact-automation-list">
            {items.map((task) => (
              <ControlButton key={task.id} onClick={() => setSelectedId(task.id)}>
                <ApplicationIcon index={4} />
                <span>
                  <strong>{task.name}</strong>
                  <small>
                    {formatFrequency(fromAutomationTaskWire(task).frequency)} ·{' '}
                    {task.enabled ? interfaceCopy('已开启') : interfaceCopy('已暂停')}
                  </small>
                </span>
              </ControlButton>
            ))}
          </div>
        )}
      </QueryMessage>
    </ResourceExplorer>
  );
}
