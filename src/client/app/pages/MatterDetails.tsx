import {
  App as AntdApp,
  Alert,
  Avatar,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Skeleton,
  Tag,
  Tooltip
} from 'antd';
import {
  BookOpen,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronRight,
  Clock,
  FileCheck2,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Target,
  X
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type {
  CollaborationRunView,
  MatterEventView,
  MatterFactView,
  MatterImpactView,
  MatterMemberView,
  MatterCollaborationEntryView,
  MatterRunContextRequest,
  MatterState
} from '@tlaic/shared/api';
import { mattersApi } from '@tlaic/shared/api';
import { createClientIdempotencyKey } from '@tlaic/shared/api';
import {
  useAddMatterMember,
  useBindMatterGoal,
  useCancelMatterGoalBinding,
  useCollaborationMessageAssignments,
  useCompleteMatter,
  useMatter,
  useMatterDocuments,
  useMatterEvents,
  useMatterGoalBindings,
  useMatterMembers,
  useMatterFacts,
  useMatterImpact,
  useMatterReentry,
  useMarkMatterViewed,
  useOpenMatterCollaboration,
  useMatterMemory,
  useRecordMatterFact,
  useRemoveMatterMember,
  useReviseMatterGoalBinding,
  useUpdateMatter,
  useUpdateMatterMemory,
  useUsers
} from '@tlaic/shared/hooks';
import { useOfficePreview } from '@tlaic/shared/agent';
import './MatterDetails.css';
import { ExperienceSkillDraft } from './ExperienceSkillDraft';
import { CollaborationReentry } from './collaborationReentry';
import { MatterFactDetails, MatterFactStatus } from './matterFactPresentation';
import { mergeTextDraft } from '@tlaic/shared/utils/mergeTextDraft';
import { matterEntrySelection } from './matterRunSelection';

type Section = 'details' | 'discussion' | 'artifacts' | 'relations' | 'activity';
const sections = [
  { key: 'details', label: '详情', shortLabel: '详情' },
  { key: 'discussion', label: '讨论', shortLabel: '讨论' },
  { key: 'artifacts', label: '成果', shortLabel: '成果' },
  { key: 'relations', label: '关联', shortLabel: '关联' },
  { key: 'activity', label: '动态', shortLabel: '动态' }
] as const;
const stateLabels: Record<MatterState, string> = {
  draft: '草稿',
  active: '进行中',
  blocked: '受阻',
  completed: '已完成',
  cancelled: '已取消'
};
const memberRoles: Record<MatterMemberView['role'], string> = {
  owner: '负责人',
  contributor: '参与者',
  reviewer: '评审者',
  observer: '观察者'
};

function memberInitials(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 1) : '成';
}

const matterPriorityLabels: Record<string, string> = {
  low: '低优先级',
  normal: '普通',
  high: '高优先级',
  urgent: '紧急'
};

function matterPriorityLabel(priority: string): string {
  return matterPriorityLabels[priority] ?? '优先级';
}

function matterProgressLabel(at: string): string {
  const time = new Date(at).getTime();
  if (Number.isNaN(time)) return '最近更新';
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return '刚刚更新';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(at).toLocaleDateString('zh-CN');
}

function formatFactDue(at: string): string {
  const time = new Date(at).getTime();
  if (Number.isNaN(time)) return '未定';
  const target = new Date(at);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((target.getTime() - midnight.getTime()) / 86400000);
  const timeLabel = target.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  if (dayDiff <= 0) return `今天 ${timeLabel}`;
  if (dayDiff === 1) return `明天 ${timeLabel}`;
  if (dayDiff === 2) return `后天 ${timeLabel}`;
  return target.toLocaleDateString('zh-CN');
}

function MatterObjectiveText({ text }: { text: string }) {
  if (text.length < 100) return <span>{text}</span>;
  return (
    <details className="matter-objective-disclosure">
      <summary>
        <span>{text}</span>
        <ChevronRight size={13} aria-hidden />
      </summary>
    </details>
  );
}

export function MatterDetails({
  matterId,
  collaborationId,
  currentUserId,
  currentRun,
  onBack,
  onChanged,
  onContinue
}: {
  matterId: string;
  collaborationId?: string;
  currentUserId?: string;
  currentRun?: Pick<CollaborationRunView, 'runId' | 'goal' | 'goalProgress'>;
  onBack: () => void;
  onChanged: () => void;
  onContinue?: (entry: MatterCollaborationEntryView, context: MatterRunContextRequest) => void;
}) {
  const { message, modal } = AntdApp.useApp();
  const openCollaboration = useOpenMatterCollaboration();
  const openingRef = useRef(false);
  const activeEntryRef = useRef(true);
  useEffect(() => {
    activeEntryRef.current = true;
    return () => {
      activeEntryRef.current = false;
    };
  }, []);
  const [opening, setOpening] = useState(false);
  const [entryError, setEntryError] = useState('');

  async function continueCollaboration() {
    if (!onContinue || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setEntryError('');
    try {
      const entry = await openCollaboration.mutateAsync(matterId);
      const canAdvance =
        entry.matter.accountableOwner.id === currentUserId &&
        (entry.matter.state === 'active' || entry.matter.state === 'blocked');
      const goals = canAdvance ? (await mattersApi.goalBindings(matterId)).data : [];
      if (!activeEntryRef.current) return;
      onContinue(entry, matterEntrySelection(entry.matter, currentUserId, goals));
    } catch (error) {
      if (activeEntryRef.current)
        setEntryError(error instanceof Error ? error.message : '暂时无法打开协作，请重试。');
    } finally {
      openingRef.current = false;
      if (activeEntryRef.current) setOpening(false);
    }
  }
  const [section, setSection] = useState<Section>('details');
  const [editBase, setEditBase] = useState({ title: '', description: '' });
  const [editVersion, setEditVersion] = useState<number>();
  const [completionVersion, setCompletionVersion] = useState<number>();
  const [completionError, setCompletionError] = useState('');
  const [memoryRevision, setMemoryRevision] = useState<number>();
  const [memoryDraft, setMemoryDraft] = useState('');
  const [memoryBase, setMemoryBase] = useState('');
  const [memoryConflict, setMemoryConflict] = useState(false);
  const [memberOpen, setMemberOpen] = useState(false);
  const [todoOpen, setTodoOpen] = useState(false);
  const [todoForm] = Form.useForm<{ summary: string }>();
  const [after, setAfter] = useState(0);
  const [factsForm] = Form.useForm<{ title: string; description: string }>();
  const [completionForm] = Form.useForm<{ summary: string; evidence: string }>();
  const [memberForm] = Form.useForm<{
    principalId: string;
    role: 'contributor' | 'reviewer' | 'observer';
  }>();
  const detail = useMatter(matterId);
  const { openOfficePreview } = useOfficePreview();
  const bindings = useMatterGoalBindings(matterId, {
    enabled: section === 'relations' || section === 'details'
  });
  const members = useMatterMembers(matterId, { enabled: section === 'details' });
  const matterFacts = useMatterFacts(matterId);
  const recordFact = useRecordMatterFact();
  // Pending-verification facts are exactly what a dependency change marks;
  // the board offers to see which matters this one's changes would reach.
  const pendingKeys = (matterFacts.data?.data ?? [])
    .filter((fact) => fact.validity === 'pending_verification')
    .map((fact) => fact.key);
  const impact = useMatterImpact(matterId, pendingKeys);
  const reentry = useMatterReentry(matterId, { enabled: section === 'details' });
  const markViewed = useMarkMatterViewed();
  const observedEventSequence = reentry.data?.cursor.latestEventSequence;
  const memory = useMatterMemory(matterId, { enabled: section === 'details' });
  const events = useMatterEvents(matterId, after, { enabled: section === 'activity' });
  const users = useUsers({ enabled: section === 'details' });
  const documents = useMatterDocuments(matterId, {
    enabled: section === 'details' || section === 'artifacts'
  });
  const assignments = useCollaborationMessageAssignments(
    section === 'discussion' ? collaborationId : undefined,
    { enabled: section === 'discussion' && Boolean(collaborationId) }
  );
  const update = useUpdateMatter();
  const saveMemory = useUpdateMatterMemory();
  const complete = useCompleteMatter();
  const addMember = useAddMatterMember();
  const removeMember = useRemoveMatterMember();
  const bindGoal = useBindMatterGoal();
  const cancelGoal = useCancelMatterGoalBinding();
  const reviseGoal = useReviseMatterGoalBinding();
  const item = detail.data;
  const owned = Boolean(currentUserId && item?.accountableOwner.id === currentUserId);
  const terminal = item?.state === 'completed' || item?.state === 'cancelled';
  const linkedGoals =
    bindings.data?.data.filter(
      (binding) => binding.revision.state === 'active' || binding.revision.state === 'fulfilled'
    ) ?? [];
  const completedGoals = linkedGoals.filter((binding) => binding.progress?.state === 'completed');
  const userName = (id: string) =>
    (id === item?.accountableOwner.id ? item.ownerDisplayName : undefined) ||
    users.data?.find((user) => user.id === id)?.displayName ||
    (id === currentUserId ? '我' : id);

  // Open work of this Matter: todo facts that are still effective or proposed.
  // Confirming a proposal is the only state change the fact model offers, so the
  // checklist toggles exactly that instead of inventing a completion flag.
  const todoFacts = (matterFacts.data?.data ?? []).filter(
    (fact) =>
      fact.kind === 'todo' &&
      (fact.validity === 'effective' ||
        fact.validity === 'candidate' ||
        fact.validity === 'pending_verification')
  );

  // Messages the collaboration explicitly assigned to this Matter. Content is
  // owned by the transcript; this panel only lists the sourced assignments.
  const discussionItems = (assignments.data?.data ?? []).filter(
    (assignment) => assignment.matterId === matterId
  );
  const aggregates = item?.aggregates;
  const sectionCounts: Partial<Record<Section, number>> = {
    discussion: discussionItems.length || undefined,
    artifacts:
      (documents.data?.data.length ?? 0) + (documents.data?.unavailable.length ?? 0) || undefined,
    relations: linkedGoals.length + (item?.businessObjectRefs.length ?? 0) || undefined
  };
  function openArtifact(document: { documentId: string; name: string }) {
    openOfficePreview({ documentId: document.documentId, name: document.name });
  }
  const headingMenuItems =
    owned && !terminal
      ? [
          { key: 'edit', label: '编辑事项', icon: <Pencil size={14} /> },
          ...(item?.state === 'blocked'
            ? [{ key: 'active', label: '恢复进行', icon: <Play size={14} /> }]
            : [{ key: 'block', label: '标记受阻', icon: <Clock size={14} /> }]),
          { type: 'divider' as const },
          { key: 'complete', label: '验收事项', icon: <CheckCheck size={14} /> },
          { key: 'cancel', label: '取消事项', icon: <X size={14} />, danger: true }
        ]
      : [];
  async function recordTodo(summary: string) {
    await recordFact.mutateAsync({
      matterId,
      kind: 'todo',
      key: `todo.${createClientIdempotencyKey('matter-todo')}`,
      summary,
      sourceRef: `manual:${currentUserId}`,
      confirm: true
    });
  }

  function confirmFact(fact: MatterFactView) {
    void perform(
      () =>
        recordFact.mutateAsync({
          matterId,
          kind: fact.kind,
          key: fact.key,
          value: fact.value,
          summary: fact.summary,
          sourceRef: fact.sourceRef,
          confirm: true,
          supersedes: fact.factId
        }),
      '提议已确认，当前决定已更新'
    );
  }

  async function perform(
    action: () => Promise<unknown>,
    success: string,
    onError?: (detail: string) => void
  ) {
    try {
      await action();
      onChanged();
      void message.success(success);
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : '操作失败，请稍后重试';
      onError?.(detail);
      void message.error(detail);
      return false;
    }
  }
  function changeState(state: Exclude<MatterState, 'completed'>) {
    if (!item) return;
    const command = () =>
      update.mutateAsync({ matterId, expectedRowVersion: item.rowVersion, state });
    if (state === 'cancelled') {
      void modal
        .confirm({
          title: '取消这个事项？',
          content: '取消后会保留事项、记忆和协作记录。',
          okText: '取消事项',
          cancelText: '继续保留',
          okButtonProps: { danger: true },
          onOk: async () => {
            if (!(await perform(command, '事项已取消'))) throw new Error('cancel failed');
          }
        })
        .then(
          () => undefined,
          () => undefined
        );
    } else {
      void perform(command, '事项状态已更新');
    }
  }
  function changeSection(next: Section) {
    setSection(next);
  }
  function openEdit() {
    if (!item) return;
    factsForm.setFieldsValue({ title: item.title, description: item.description });
    setEditBase({ title: item.title, description: item.description });
    setEditVersion(item.rowVersion);
  }
  function openCompletion() {
    if (!item) return;
    completionForm.setFieldsValue({
      summary: `验收事项：${item.title}\n${completedGoals.flatMap((goal) => goal.revision.contributionCriteria).join('\n')}`,
      evidence: item.businessObjectRefs.join('\n')
    });
    setCompletionError('');
    setCompletionVersion(item.rowVersion);
  }

  if (detail.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (!item || detail.error)
    return (
      <div className="matter-details">
        <Button onClick={onBack}>返回事项</Button>
        <Alert
          type="error"
          title="事项暂时无法读取"
          description="关联与事项成员权限独立，请刷新后重试。"
        />
        <Button onClick={() => void detail.refetch()}>重试</Button>
      </div>
    );

  return (
    <section className="matter-details" aria-label="事项详情">
      <header className="matter-details-heading">
        <span className="matter-details-mark" data-state={item.state} aria-hidden>
          <FileText size={18} />
        </span>
        <div className="matter-details-heading-main">
          <div className="matter-details-heading-title">
            <h2>{item.title}</h2>
          </div>
          <div className="matter-details-heading-meta">
            {item.workspace?.priority && item.workspace.priority !== 'normal' ? (
              <span className="matter-priority" data-priority={item.workspace.priority}>
                {matterPriorityLabel(item.workspace.priority)}
              </span>
            ) : null}
            {item.workspace?.external ? <span className="matter-external">对外</span> : null}
            <span className="matter-details-state" data-state={item.state}>
              {stateLabels[item.state]}
            </span>
            <small>负责人 · {userName(item.accountableOwner.id)}</small>
          </div>
        </div>
        <div className="matter-details-heading-actions">
          {headingMenuItems.length ? (
            <Dropdown
              trigger={['click']}
              menu={{
                items: headingMenuItems,
                onClick: ({ key }) => {
                  if (key === 'edit') openEdit();
                  else if (key === 'block') changeState('blocked');
                  else if (key === 'active') changeState('active');
                  else if (key === 'cancel') changeState('cancelled');
                  else if (key === 'complete') openCompletion();
                }
              }}
            >
              <Button
                type="text"
                size="small"
                aria-label="事项操作"
                icon={<MoreHorizontal size={16} />}
              />
            </Dropdown>
          ) : null}
          <Button
            type="text"
            size="small"
            aria-label="关闭事项详情"
            icon={<X size={16} />}
            onClick={onBack}
          />
        </div>
      </header>
      {onContinue && (
        <div className="matter-details-continue">
          <Button
            type="primary"
            icon={<MessageSquare size={16} />}
            loading={opening}
            onClick={() => void continueCollaboration()}
          >
            继续协作
          </Button>
          <p>带上已有背景和成果，接着处理这个事项。</p>
          {entryError && <Alert type="error" title="协作暂时无法打开" description={entryError} />}
        </div>
      )}
      <nav className="matter-details-tabs tm-option-switch" aria-label="事项详情导航">
        {sections.map(({ key, label, shortLabel }) => {
          const count = sectionCounts[key];
          return (
            <button
              type="button"
              key={key}
              aria-label={label}
              title={label}
              aria-pressed={section === key}
              onClick={() => changeSection(key)}
            >
              {shortLabel}
              {count ? <span className="matter-details-tab-count">{count}</span> : null}
            </button>
          );
        })}
      </nav>

      {section === 'discussion' && (
        <div className="matter-details-body">
          <p className="matter-details-hint">
            协作中指派到这个事项的消息。消息内容留在会话里，这里只记录来源。
          </p>
          {!collaborationId ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="从协作页打开事项时，这里会显示指派的讨论。"
            />
          ) : assignments.isLoading ? (
            <Skeleton active />
          ) : assignments.error ? (
            <Alert
              type="error"
              title="讨论读取失败"
              action={<Button onClick={() => void assignments.refetch()}>重试</Button>}
            />
          ) : discussionItems.length ? (
            <ul className="matter-discussion-list" aria-label="指派的讨论消息">
              {discussionItems.map((assignment) => (
                <li key={assignment.assignmentId}>
                  <span className="matter-discussion-source" data-source={assignment.source}>
                    {assignment.source === 'explicit' ? '已指派' : '建议'}
                  </span>
                  <span>
                    <strong>{assignment.messageId}</strong>
                    <small>
                      {userName(assignment.assignedById)} ·{' '}
                      {new Date(assignment.createdAt).toLocaleString('zh-CN')}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="还没有指派到这个事项的讨论。"
            />
          )}
        </div>
      )}

      {section === 'artifacts' && (
        <div className="matter-details-body">
          <p className="matter-details-hint">
            已核验的交付物。每条都记录来源执行与摘要，不会冒充文档的当前版本。
          </p>
          {documents.isLoading ? (
            <Skeleton active />
          ) : documents.error ? (
            <Alert
              type="error"
              title="成果读取失败"
              action={<Button onClick={() => void documents.refetch()}>重试</Button>}
            />
          ) : (documents.data?.data.length ?? 0) || (documents.data?.unavailable.length ?? 0) ? (
            <>
              <ul className="matter-artifact-list" aria-label="已核验成果">
                {(documents.data?.data ?? []).map((document) => (
                  <li key={`${document.documentId}-${document.version}`}>
                    <span className="matter-artifact-icon" data-format={document.format}>
                      {document.format.toUpperCase()}
                    </span>
                    <span className="matter-artifact-main">
                      <strong>
                        {document.name}
                        <em>v{document.version}</em>
                      </strong>
                      <small>
                        {document.recordedAt
                          ? new Date(document.recordedAt).toLocaleString('zh-CN')
                          : '来源执行已记录'}
                      </small>
                    </span>
                    <Button size="small" onClick={() => openArtifact(document)}>
                      打开
                    </Button>
                  </li>
                ))}
              </ul>
              {(documents.data?.unavailable.length ?? 0) ? (
                <details className="matter-artifact-unavailable">
                  <summary>
                    暂不可用的成果 <span>{documents.data?.unavailable.length}</span>
                  </summary>
                  <ul>
                    {(documents.data?.unavailable ?? []).map((document) => (
                      <li key={`${document.documentId}-${document.version}`}>
                        <span className="matter-artifact-main">
                          <strong>{document.name}</strong>
                          <small>
                            {document.reason === 'digest_mismatch' ? '校验不一致' : '版本不可用'} ·
                            版本 {document.version}
                          </small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有已核验的成果。" />
          )}
        </div>
      )}

      {section === 'details' && (
        <div className="matter-details-body">
          <h3 className="matter-details-section-title">目标</h3>
          <div className="matter-details-description">
            <ReactMarkdown>
              {item.description || '补充背景、协作边界与验收标准，让下一次接手更顺畅。'}
            </ReactMarkdown>
          </div>
          {item.workspace?.stages?.length ? (
            <>
              <h3 className="matter-details-section-title">当前状态</h3>
              <ol className="matter-stage-ladder" aria-label="当前状态">
                {item.workspace.stages.map((stage, index) => (
                  <li
                    key={stage.key}
                    data-state={stage.state}
                    data-current={stage.key === item.workspace?.stageKey}
                  >
                    <span className="matter-stage-dot" aria-hidden>
                      {stage.state === 'completed' ? <Check size={10} /> : index + 1}
                    </span>
                    <small>{stage.label}</small>
                  </li>
                ))}
              </ol>
            </>
          ) : null}
          {aggregates?.latestProgress ? (
            <>
              <h3 className="matter-details-section-title">最新进展</h3>
              <div className="matter-progress-card">
                <header>
                  <Clock size={13} aria-hidden />
                  {matterProgressLabel(aggregates.latestProgress.at)}
                  {aggregates.latestProgress.actorName
                    ? ` · ${aggregates.latestProgress.actorName}`
                    : ''}
                </header>
                <p>{aggregates.latestProgress.summary || '本轮协作更新了这个事项。'}</p>
              </div>
            </>
          ) : null}
          {matterFacts.isLoading ||
          matterFacts.error ||
          (matterFacts.data?.data ?? []).some((fact) => fact.kind !== 'todo') ? (
            <MatterFactsBoard
              facts={(matterFacts.data?.data ?? []).filter((fact) => fact.kind !== 'todo')}
              loading={matterFacts.isLoading}
              error={matterFacts.error}
              canConfirm={owned && !terminal}
              confirming={recordFact.isPending}
              onConfirm={confirmFact}
            />
          ) : null}
          <section className="matter-todo-list" aria-label="待处理事项">
            <h3 className="matter-details-section-title">待处理事项</h3>
            {todoFacts.length ? (
              <ul>
                {todoFacts.map((fact) => (
                  <li key={fact.factId} data-effective={fact.validity === 'effective'}>
                    <Checkbox
                      checked={fact.validity === 'effective'}
                      disabled={!owned || terminal || fact.validity === 'effective'}
                      aria-label={`完成待办：${fact.summary}`}
                      onChange={() => confirmFact(fact)}
                    />
                    <span className="matter-todo-main">
                      <strong>{fact.summary}</strong>
                      <small>
                        {fact.validity === 'effective' ? '已确认' : '待确认'}
                        {fact.recordedById ? ` · ${userName(fact.recordedById)}` : ''}
                      </small>
                    </span>
                    <Tooltip
                      title={`记录时间：${new Date(fact.occurredAt).toLocaleString('zh-CN')}`}
                    >
                      <span className="matter-todo-due">
                        <CalendarClock size={12} aria-hidden />
                        {formatFactDue(fact.occurredAt)}
                      </span>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="matter-details-hint">还没有待处理事项。</p>
            )}
            {owned && !terminal ? (
              <Button
                type="text"
                size="small"
                className="matter-todo-add"
                icon={<Plus size={14} />}
                loading={recordFact.isPending}
                onClick={() => setTodoOpen(true)}
              >
                添加待办
              </Button>
            ) : null}
          </section>
          <h3 className="matter-details-section-title">相关成果</h3>
          {documents.isLoading ? (
            <Skeleton active paragraph={{ rows: 2 }} />
          ) : (documents.data?.data.length ?? 0) ? (
            <ul className="matter-artifact-list" aria-label="相关成果">
              {(documents.data?.data ?? []).map((document) => (
                <li key={`${document.documentId}-${document.version}`}>
                  <span className="matter-artifact-icon" data-format={document.format}>
                    {document.format.toUpperCase()}
                  </span>
                  <span className="matter-artifact-main">
                    <strong>
                      {document.name}
                      <em>v{document.version}</em>
                    </strong>
                    <small>
                      {document.recordedAt
                        ? new Date(document.recordedAt).toLocaleString('zh-CN')
                        : '来源执行已记录'}
                    </small>
                  </span>
                  <Button size="small" onClick={() => openArtifact(document)}>
                    打开
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="matter-details-hint">还没有已核验的成果。</p>
          )}
          <h3 className="matter-details-section-title">相关成员</h3>
          <div className="matter-member-strip" aria-label="相关成员">
            {(members.data?.data ?? [])
              .filter((member) => member.status === 'active')
              .map((member) => (
                <Tooltip key={member.principal.id} title={memberRoles[member.role]}>
                  <Avatar>{memberInitials(userName(member.principal.id))}</Avatar>
                </Tooltip>
              ))}
            {owned && !terminal ? (
              <button
                type="button"
                className="matter-member-add"
                aria-label="添加事项成员"
                onClick={() => setMemberOpen(true)}
              >
                <Plus size={14} aria-hidden />
              </button>
            ) : null}
          </div>
          <MatterImpactNotice
            impacts={impact.data?.data ?? []}
            loading={impact.isLoading && pendingKeys.length > 0}
          />
          <CollaborationReentry
            sections={reentry.data?.sections ?? []}
            loading={reentry.isLoading}
            error={reentry.error}
            marking={markViewed.isPending}
            requiresReadRefresh={reentry.data?.cursor.requiresReadRefresh}
            hasUnread={Boolean(
              reentry.data?.sections.some((section) => section.kind === 'changed')
            )}
            onMarkViewed={
              typeof observedEventSequence === 'number' &&
              Number.isSafeInteger(observedEventSequence) &&
              observedEventSequence >= 0
                ? () => {
                    void markViewed
                      .mutateAsync({ matterId, throughEventSequence: observedEventSequence })
                      .catch(() => {
                        message.error('标记已读失败，请稍后重试。');
                      });
                  }
                : undefined
            }
          />
          <h3 className="matter-details-section-title">背景与验收标准</h3>
          <div className="matter-details-references">
            <span>
              验收由负责人确认；交付物与来源保存在「成果」与「动态」里，验收前不会被改写。
            </span>
          </div>
          <div className="matter-journey" aria-label="事项推进与沉淀">
            <button type="button" onClick={() => changeSection('relations')}>
              <span className="matter-journey-icon">
                <Target size={17} aria-hidden />
              </span>
              <span>
                <strong>跟进目标</strong>
                <small>
                  {bindings.isLoading
                    ? '正在读取进展'
                    : bindings.error
                      ? '进展暂不可用'
                      : linkedGoals.length
                        ? `${completedGoals.length} / ${linkedGoals.length} 个目标已完成`
                        : '关联目标，持续推进'}
                </small>
              </span>
              <ChevronRight size={14} aria-hidden />
            </button>
            <button type="button" onClick={() => changeSection('artifacts')}>
              <span className="matter-journey-icon">
                <FileCheck2 size={17} aria-hidden />
              </span>
              <span>
                <strong>成果与交付</strong>
                <small>
                  {memory.data?.text.trim() ? '已沉淀持续记忆与成果' : '沉淀事实与交付物'}
                </small>
              </span>
              <ChevronRight size={14} aria-hidden />
            </button>
            <button type="button" onClick={() => changeSection('activity')}>
              <span className="matter-journey-icon">
                <CheckCheck size={17} aria-hidden />
              </span>
              <span>
                <strong>验收记录</strong>
                <small>
                  {item.state === 'completed'
                    ? '已人工验收 · 查看依据'
                    : item.state === 'cancelled'
                      ? '事项已取消 · 记录保留'
                      : '交付后，由负责人验收'}
                </small>
              </span>
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>
          {item.businessObjectRefs.length > 0 && (
            <details className="matter-details-references">
              <summary>
                来源与业务关联 <span>{item.businessObjectRefs.length}</span>
              </summary>
              {item.businessObjectRefs.map((ref) => (
                <Tag key={ref}>{ref}</Tag>
              ))}
            </details>
          )}
          <details className="matter-details-references">
            <summary>执行依据</summary>
            <div className="matter-details-meta">
              <span>更新于 {new Date(item.updatedAt).toLocaleString('zh-CN')}</span>
            </div>
          </details>
          {owned && !terminal && item.state === 'draft' && (
            <div className="matter-details-actions">
              <Button loading={update.isPending} onClick={() => changeState('active')}>
                开始推进
              </Button>
            </div>
          )}
          {item.state === 'completed' && (
            <Alert
              type="success"
              title="事项已验收"
              description="验收说明和依据已保存在记录中。"
              action={
                <Button type="text" onClick={() => setSection('activity')}>
                  查看记录
                </Button>
              }
            />
          )}
          {item.state === 'completed' && currentUserId ? (
            <ExperienceSkillDraft key={matterId} matterId={matterId} />
          ) : null}
        </div>
      )}

      {section === 'details' && (
        <div className="matter-details-body">
          <p className="matter-details-hint">
            保存长期有效的事实、约定与交接要点。每轮执行会读取最新内容。
          </p>
          {memory.isLoading ? (
            <Skeleton active />
          ) : memory.error ? (
            <Alert
              type="error"
              title="事项记忆读取失败"
              action={<Button onClick={() => void memory.refetch()}>重试</Button>}
            />
          ) : (
            memory.data && (
              <>
                {memoryRevision !== undefined ? (
                  <>
                    {memoryConflict && (
                      <Alert
                        type="warning"
                        title="同一段内容有不同修改"
                        description={
                          <>
                            <p>草稿已保留。选择要保留的内容后保存。</p>
                            <pre style={{ whiteSpace: 'pre-wrap' }}>{memory.data.text}</pre>
                            <Button
                              onClick={() => {
                                setMemoryBase(memory.data!.text);
                                setMemoryRevision(memory.data!.revision);
                                setMemoryConflict(false);
                              }}
                            >
                              保留我的内容
                            </Button>
                            <Button
                              onClick={() => {
                                setMemoryDraft(memory.data!.text);
                                setMemoryBase(memory.data!.text);
                                setMemoryRevision(memory.data!.revision);
                                setMemoryConflict(false);
                              }}
                            >
                              使用最新内容
                            </Button>
                          </>
                        }
                      />
                    )}
                    <Input.TextArea
                      aria-label="事项记忆内容"
                      value={memoryDraft}
                      onChange={(event) => setMemoryDraft(event.target.value)}
                      rows={12}
                      maxLength={16384}
                      showCount
                    />
                    <div className="matter-details-actions">
                      <Button
                        type="primary"
                        loading={saveMemory.isPending}
                        disabled={!memory.data.canEdit}
                        onClick={() =>
                          void (async () => {
                            if (
                              await perform(async () => {
                                const latest = await memory.refetch();
                                if (!latest.data || latest.error)
                                  throw latest.error ?? new Error('暂时无法读取记忆');
                                const merged = mergeTextDraft(
                                  memoryBase,
                                  memoryDraft,
                                  latest.data.text
                                );
                                if (merged.conflict) {
                                  setMemoryConflict(true);
                                  throw new Error('同一段内容有不同修改，请选择要保留的内容');
                                }
                                return saveMemory.mutateAsync({
                                  matterId,
                                  text: merged.text,
                                  expectedRevision: latest.data.revision
                                });
                              }, '事项记忆已保存')
                            )
                              setMemoryRevision(undefined);
                          })()
                        }
                      >
                        保存记忆
                      </Button>
                      <Button onClick={() => setMemoryRevision(undefined)}>取消编辑</Button>
                    </div>
                  </>
                ) : (
                  <>
                    <header className="matter-memory-heading">
                      <BookOpen size={17} aria-hidden />
                      <strong>事项记忆</strong>
                    </header>
                    <div className="matter-details-memory">
                      <ReactMarkdown>
                        {memory.data.text || '还没有持续记忆，可以先记录业务事实和协作约定。'}
                      </ReactMarkdown>
                    </div>
                    {memory.data.canEdit && (
                      <Button
                        icon={<Pencil size={14} />}
                        onClick={() => {
                          setMemoryDraft(memory.data.text);
                          setMemoryBase(memory.data.text);
                          setMemoryConflict(false);
                          setMemoryRevision(memory.data.revision);
                        }}
                      >
                        编辑记忆
                      </Button>
                    )}
                  </>
                )}
              </>
            )
          )}
        </div>
      )}

      {section === 'relations' && (
        <div className="matter-details-body">
          <p className="matter-details-hint">目标保留明确的验收约定，任务进展来自实际协作运行。</p>
          {bindings.isLoading ? (
            <Skeleton active />
          ) : bindings.error ? (
            <Alert type="error" title="目标暂时无法读取" />
          ) : bindings.data?.data.length ? (
            bindings.data.data.map((binding) => {
              const progress =
                currentRun?.goalProgress?.id === binding.goalId &&
                (!binding.progress ||
                  currentRun.goalProgress.version === binding.progress.checkpointVersion)
                  ? currentRun.goalProgress
                  : undefined;
              return (
                <article className="matter-details-goal" key={binding.bindingId}>
                  <header>
                    <Target size={15} />
                    <strong>
                      <MatterObjectiveText
                        text={
                          progress?.title ||
                          (currentRun?.goal.id === binding.goalId
                            ? currentRun.goal.title
                            : '关联目标')
                        }
                      />
                    </strong>
                    <Tag>
                      {
                        {
                          primary: '主要',
                          required: '必须',
                          supporting: '支持',
                          observational: '观察'
                        }[binding.revision.role]
                      }
                    </Tag>
                  </header>
                  <small>
                    {
                      {
                        proposed: '待确认',
                        active: '已关联',
                        fulfilled: '已履行',
                        waived: '已豁免',
                        superseded: '已更新',
                        cancelled: '已解除'
                      }[binding.revision.state]
                    }
                  </small>
                  {binding.progress ? (
                    <p className="matter-details-hint">
                      最新进展：
                      {
                        {
                          active: '进行中',
                          waiting_user: '等待补充',
                          paused: '已暂停',
                          blocked: '受阻',
                          completed: '目标已完成',
                          cancelled: '目标已取消'
                        }[binding.progress.state]
                      }
                      {binding.progress.goalRevision !== binding.revision.goalRevision.revision ||
                      binding.progress.contractDigest !== binding.revision.goalRevision.digest
                        ? ' · 目标约定已有更新'
                        : ''}
                      {binding.progress.collaborationId ? (
                        <>
                          {' '}
                          ·{' '}
                          <a
                            href={`/?cid=${encodeURIComponent(binding.progress.collaborationId)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            查看最新协作
                          </a>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {progress && (
                    <>
                      <p className="matter-details-task-progress">
                        {progress.accepted} / {progress.total} 项任务已验收
                      </p>
                      <progress
                        className="matter-goal-progress"
                        aria-label="目标任务验收进度"
                        max={Math.max(progress.total, 1)}
                        value={progress.accepted}
                      />
                      <ul className="matter-details-task-list">
                        {progress.tasks.map((task) => (
                          <li key={task.id} data-state={task.state}>
                            <span className="matter-task-mark" aria-hidden>
                              {task.state === 'accepted' ? <Check size={12} /> : null}
                            </span>
                            <MatterObjectiveText text={task.objective} />
                            <Tag>
                              {
                                {
                                  queued: '待执行',
                                  running: '执行中',
                                  verifying: '待核验',
                                  accepted: '已验收',
                                  blocked: '受阻',
                                  cancelled: '已取消'
                                }[task.state]
                              }
                            </Tag>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {owned &&
                    !terminal &&
                    currentRun?.goal.id === binding.goalId &&
                    currentRun.goalProgress?.id === binding.goalId &&
                    currentRun.goalProgress.sourceRunId &&
                    ['active', 'waiting_user', 'paused', 'blocked'].includes(
                      currentRun.goalProgress.state
                    ) &&
                    ['active', 'cancelled'].includes(binding.revision.state) && (
                      <Button
                        size="small"
                        loading={reviseGoal.isPending}
                        onClick={() =>
                          void perform(
                            () =>
                              reviseGoal.mutateAsync({
                                matterId,
                                bindingId: binding.bindingId,
                                expectedRevision: binding.revision.revision,
                                goalId: binding.goalId,
                                goalRunId: currentRun.goalProgress!.sourceRunId!,
                                goalCheckpointVersion: currentRun.goalProgress!.version,
                                role: binding.revision.role,
                                contributionCriteria: binding.revision.contributionCriteria
                              }),
                            binding.revision.state === 'cancelled'
                              ? '目标已重新关联'
                              : '目标约定已更新'
                          )
                        }
                      >
                        {binding.revision.state === 'cancelled'
                          ? '重新关联当前目标'
                          : '更新到当前目标'}
                      </Button>
                    )}
                  {owned && !terminal && binding.revision.state === 'active' && (
                    <Button
                      size="small"
                      type="text"
                      danger
                      onClick={() => {
                        void modal
                          .confirm({
                            title: '解除这个目标约定？',
                            content:
                              '已开始的运行会保留接收时的目标快照，后续运行使用更新后的事项约定。',
                            okText: '解除约定',
                            cancelText: '保留',
                            onOk: async () => {
                              if (
                                !(await perform(
                                  () =>
                                    cancelGoal.mutateAsync({
                                      matterId,
                                      bindingId: binding.bindingId,
                                      expectedRevision: binding.revision.revision
                                    }),
                                  '目标约定已解除'
                                ))
                              )
                                throw new Error('goal change failed');
                            }
                          })
                          .then(
                            () => undefined,
                            () => undefined
                          );
                      }}
                    >
                      解除目标约定
                    </Button>
                  )}
                </article>
              );
            })
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未关联执行目标" />
          )}
          {owned &&
            !terminal &&
            currentRun?.goalProgress?.sourceRunId &&
            ['active', 'waiting_user', 'paused', 'blocked', 'completed'].includes(
              currentRun.goalProgress.state
            ) &&
            !bindings.data?.data.some((binding) => binding.goalId === currentRun.goal.id) && (
              <Button
                icon={<Plus size={14} />}
                loading={bindGoal.isPending}
                onClick={() =>
                  void perform(
                    () =>
                      bindGoal.mutateAsync({
                        matterId,
                        goalId: currentRun.goal.id,
                        goalRunId: currentRun.goalProgress!.sourceRunId!,
                        goalCheckpointVersion: currentRun.goalProgress!.version,
                        role: bindings.data?.data.some(
                          (binding) =>
                            binding.revision.state === 'active' &&
                            binding.revision.role === 'primary'
                        )
                          ? 'supporting'
                          : 'primary'
                      }),
                    '当前目标已关联'
                  )
                }
              >
                关联{currentRun.goalProgress.state === 'completed' ? '已完成' : '当前'}目标
              </Button>
            )}
        </div>
      )}

      {section === 'details' && (
        <div className="matter-details-body">
          <p className="matter-details-hint">
            事项成员负责持续工作与交接。加入事项后可访问这里的事实与记忆。
          </p>
          {members.isLoading ? (
            <Skeleton active />
          ) : members.error ? (
            <Alert type="error" title="事项成员读取失败" />
          ) : (
            (members.data?.data ?? [])
              .filter((member) => member.status === 'active')
              .map((member) => (
                <div className="matter-details-member" key={member.principal.id}>
                  <span>
                    <strong>{userName(member.principal.id)}</strong>
                    <small>{memberRoles[member.role]}</small>
                  </span>
                  {owned && member.role !== 'owner' && (
                    <Button
                      type="text"
                      size="small"
                      danger
                      loading={removeMember.isPending}
                      onClick={() => {
                        void modal
                          .confirm({
                            title: '移除事项成员？',
                            content: `${userName(member.principal.id)} 将失去此事项的访问权限。`,
                            okText: '移除',
                            cancelText: '保留',
                            onOk: async () => {
                              if (
                                !(await perform(
                                  () =>
                                    removeMember.mutateAsync({
                                      matterId,
                                      principalId: member.principal.id
                                    }),
                                  '事项成员已移除'
                                ))
                              )
                                throw new Error('remove failed');
                            }
                          })
                          .then(
                            () => undefined,
                            () => undefined
                          );
                      }}
                    >
                      移除
                    </Button>
                  )}
                </div>
              ))
          )}
          {owned && (
            <Button
              icon={<Plus size={14} />}
              onClick={() => {
                memberForm.resetFields();
                setMemberOpen(true);
              }}
            >
              添加事项成员
            </Button>
          )}
        </div>
      )}

      {section === 'activity' && (
        <div className="matter-details-body">
          {events.isLoading ? (
            <Skeleton active />
          ) : events.error ? (
            <Alert type="error" title="事项记录读取失败" />
          ) : (
            <ol className="matter-details-history">
              {events.data?.data.map((event) => (
                <li key={event.eventId} data-event-type={event.type}>
                  <strong>{eventLabel(event)}</strong>
                  <small>
                    {new Date(event.occurredAt).toLocaleString('zh-CN')} ·{' '}
                    {userName(event.actor.id)}
                  </small>
                  {typeof event.payload.summary === 'string' && <p>{event.payload.summary}</p>}
                  {Array.isArray(event.payload.evidenceRefs) &&
                    event.payload.evidenceRefs
                      .filter((ref): ref is string => typeof ref === 'string')
                      .map((ref) => <Tag key={ref}>{ref}</Tag>)}
                </li>
              ))}
            </ol>
          )}
          <div className="matter-details-actions">
            {after > 0 && <Button onClick={() => setAfter(0)}>返回最初记录</Button>}
            {events.data?.data.length === 100 && (
              <Button onClick={() => setAfter(events.data!.data[99].sequence)}>后续记录</Button>
            )}
          </div>
        </div>
      )}

      <Modal
        className="collaboration-experience-modal"
        title="编辑事项"
        open={editVersion !== undefined}
        onCancel={() => setEditVersion(undefined)}
        okText="保存事项"
        cancelText="取消"
        confirmLoading={update.isPending}
        onOk={() => factsForm.submit()}
      >
        <Form
          form={factsForm}
          layout="vertical"
          onFinish={(values) =>
            void (async () => {
              if (
                editVersion !== undefined &&
                (await perform(
                  () =>
                    update.mutateAsync({
                      matterId,
                      ...(values.title.trim() !== editBase.title
                        ? { title: values.title.trim() }
                        : {}),
                      ...((values.description?.trim() ?? '') !== editBase.description
                        ? { description: values.description?.trim() ?? '' }
                        : {})
                    }),
                  '事项已更新'
                ))
              )
                setEditVersion(undefined);
            })()
          }
        >
          <Form.Item
            name="title"
            label="事项标题"
            rules={[{ required: true, whitespace: true, message: '请输入事项标题' }]}
          >
            <Input maxLength={160} />
          </Form.Item>
          <Form.Item name="description" label="背景与验收标准">
            <Input.TextArea rows={7} maxLength={4096} showCount />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        className="collaboration-experience-modal"
        title="验收事项"
        open={completionVersion !== undefined}
        onCancel={() => setCompletionVersion(undefined)}
        okText="确认验收"
        cancelText="继续检查"
        confirmLoading={complete.isPending}
        onOk={() => completionForm.submit()}
      >
        <p>请确认交付符合约定。所有正在执行的事项运行需结束，主要和必需目标需完成后才能验收。</p>
        {completionError && (
          <Alert
            type="error"
            title="验收尚未保存"
            description={`${completionError}。填写内容已保留，可以继续处理后提交。`}
            showIcon
          />
        )}
        <Form
          form={completionForm}
          layout="vertical"
          onFinish={(values) =>
            void (async () => {
              if (
                completionVersion !== undefined &&
                (await perform(
                  () =>
                    complete.mutateAsync({
                      matterId,
                      summary: values.summary.trim(),
                      evidenceRefs: (values.evidence ?? '')
                        .split('\n')
                        .map((line) => line.trim())
                        .filter(Boolean)
                    }),
                  '事项已验收',
                  setCompletionError
                ))
              ) {
                setCompletionVersion(undefined);
                setSection('activity');
              }
            })()
          }
        >
          <Form.Item
            name="summary"
            label="验收说明"
            rules={[{ required: true, whitespace: true, message: '请填写验收说明' }]}
          >
            <Input.TextArea rows={4} maxLength={4096} />
          </Form.Item>
          <Form.Item name="evidence" label="验收依据" extra="每行一条产物或业务记录引用">
            <Input.TextArea rows={3} placeholder="例如：交付文档链接或业务记录编号" />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        className="collaboration-experience-modal"
        title="添加待办"
        open={todoOpen}
        onCancel={() => setTodoOpen(false)}
        okText="添加待办"
        cancelText="取消"
        destroyOnHidden
        confirmLoading={recordFact.isPending}
        onOk={() => todoForm.submit()}
      >
        <Form
          form={todoForm}
          layout="vertical"
          onFinish={(values) =>
            void (async () => {
              if (await perform(() => recordTodo(values.summary.trim()), '待办已添加')) {
                todoForm.resetFields();
                setTodoOpen(false);
              }
            })()
          }
        >
          <Form.Item
            name="summary"
            label="待办内容"
            rules={[
              { required: true, whitespace: true, message: '请输入待办内容' },
              { max: 200, message: '待办不超过 200 个字符' }
            ]}
          >
            <Input placeholder="例如：确认对外公告内容" />
          </Form.Item>
          <p className="matter-details-hint">
            待办会作为人工确认的事实记录在事项上，并标注记录人。
          </p>
        </Form>
      </Modal>
      <Modal
        className="collaboration-experience-modal"
        title="添加事项成员"
        open={memberOpen}
        onCancel={() => setMemberOpen(false)}
        okText="添加成员"
        cancelText="取消"
        confirmLoading={addMember.isPending}
        onOk={() => memberForm.submit()}
      >
        <Form
          form={memberForm}
          layout="vertical"
          initialValues={{ role: 'contributor' }}
          onFinish={(values) =>
            void (async () => {
              if (
                await perform(
                  () => addMember.mutateAsync({ matterId, ...values }),
                  '事项成员已添加'
                )
              )
                setMemberOpen(false);
            })()
          }
        >
          <Form.Item
            name="principalId"
            label="成员"
            rules={[{ required: true, message: '请选择成员' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              loading={users.isLoading}
              options={(users.data ?? [])
                .filter(
                  (user) =>
                    user.status === 'active' &&
                    !members.data?.data.some(
                      (member) => member.status === 'active' && member.principal.id === user.id
                    )
                )
                .map((user) => ({ value: user.id, label: user.displayName || user.email }))}
            />
          </Form.Item>
          <Form.Item name="role" label="协作角色" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'contributor', label: '参与者 · 可维护持续记忆' },
                { value: 'reviewer', label: '评审者 · 可查看与核验' },
                { value: 'observer', label: '观察者 · 可查看进展' }
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}

function eventLabel(event: MatterEventView): string {
  return (
    (
      {
        'matter.created': '创建事项',
        'matter.updated': '更新事项',
        'matter.member_added': '添加事项成员',
        'matter.member_removed': '移除事项成员',
        'matter.collaboration_bound': '关联协作',
        'matter.collaboration_unbound': '解除协作关联',
        'matter.goal_bound': '关联目标约定',
        'matter.goal_binding_revised': '更新目标约定',
        'matter.goal_unbound': '解除目标约定',
        'matter.memory_updated': '保存持续记忆',
        'matter.completed': '验收通过'
      } as Record<string, string>
    )[event.type] ?? '事项记录更新'
  );
}

/** Current standing is explicit; provenance and inactive records stay available on demand. */
function MatterFactsBoard({
  facts,
  loading,
  error,
  canConfirm,
  confirming,
  onConfirm
}: {
  facts: MatterFactView[];
  loading: boolean;
  error: unknown;
  canConfirm: boolean;
  confirming: boolean;
  onConfirm: (fact: MatterFactView) => void;
}) {
  if (loading) {
    return <p className="matter-facts-empty">正在读取已保留的结论…</p>;
  }
  if (error) {
    return (
      <p className="matter-facts-empty" role="status">
        当前结论暂时无法读取，请稍后重试。
      </p>
    );
  }
  const ordered = [...facts].sort(
    (left, right) =>
      new Date(right.recordedAt).getTime() - new Date(left.recordedAt).getTime() ||
      left.factId.localeCompare(right.factId)
  );
  const current = ordered.filter((fact) => fact.validity === 'effective');
  const pending = [
    ...ordered.filter((fact) => fact.validity === 'pending_verification'),
    ...ordered.filter((fact) => fact.validity === 'candidate')
  ];
  const history = ordered.filter(
    (fact) =>
      fact.validity === 'superseded' || fact.validity === 'revoked' || fact.validity === 'expired'
  );
  const renderFact = (fact: MatterFactView) => (
    <li key={fact.factId} className="matter-fact-row" data-validity={fact.validity}>
      <div className="matter-fact-copy">
        <div className="matter-fact-title">
          <MatterFactStatus validity={fact.validity} />
          <strong>{fact.summary || fact.key}</strong>
        </div>
        <MatterFactDetails
          sourceRef={fact.sourceRef}
          recordedAt={fact.recordedAt}
          recordKey={fact.key}
        />
      </div>
      {canConfirm && fact.validity === 'candidate' ? (
        <Button
          size="small"
          loading={confirming}
          onClick={() => onConfirm(fact)}
          aria-label={`确认事实：${fact.summary || fact.key}`}
        >
          确认提议
        </Button>
      ) : null}
    </li>
  );
  return (
    <div className="matter-facts-board" aria-label="事项事实">
      <section className="matter-facts-section" aria-label="当前事实与决定">
        <header>
          <h3>当前事实与决定</h3>
          {current.length ? <span>{current.length} 条</span> : null}
        </header>
        {current.length ? (
          <ul aria-label="已确认的事实与决定">{current.map(renderFact)}</ul>
        ) : (
          <p className="matter-facts-empty">
            {facts.length
              ? '暂无已确认的内容。'
              : '已确认的决定与约定会保留在这里，方便下次接着处理。'}
          </p>
        )}
      </section>
      {pending.length ? (
        <section className="matter-facts-section" aria-label="待处理项">
          <header>
            <h3>待处理项</h3>
            <span>{pending.length} 条</span>
          </header>
          <p className="matter-facts-hint">
            {pending.some((fact) => fact.validity === 'candidate')
              ? '提议由负责人确认后生效。'
              : '这些内容有了新变化，需要重新核验。'}
          </p>
          <ul aria-label="待处理的事实与提议">{pending.map(renderFact)}</ul>
        </section>
      ) : null}
      {history.length ? (
        <details className="matter-facts-history">
          <summary>
            <ChevronRight size={14} aria-hidden />
            <span>查看历史记录</span>
            <small>{history.length} 条</small>
          </summary>
          <ul aria-label="历史事实与决定">{history.map(renderFact)}</ul>
        </details>
      ) : null}
    </div>
  );
}

const relationKindLabels: Record<'dependency' | 'reference' | 'blocker', string> = {
  dependency: '依赖',
  reference: '引用',
  blocker: '阻塞'
};

/**
 * "Why affected": when this matter's pending-verification keys would reach
 * other matters through typed edges, show which ones and through which hop.
 * The notice never claims execution — it only explains propagation.
 */
function MatterImpactNotice({
  impacts,
  loading
}: {
  impacts?: MatterImpactView[];
  loading: boolean;
}) {
  const list = Array.isArray(impacts) ? impacts : [];
  if (loading) {
    return <p className="matter-facts-empty">正在核对关联影响…</p>;
  }
  if (!list.length) {
    return null;
  }
  return (
    <details
      className="matter-impact-notice"
      aria-label="受影响的事项"
      data-impacts={list.length}
      data-loading={String(loading)}
    >
      <summary>关联影响 · {list.length} 个事项待核验</summary>
      <ul>
        {list.map((impactItem) => (
          <li key={impactItem.matterId}>
            <strong>{impactItem.matterId}</strong>
            <small>
              {impactItem.reasons
                .map((reason) => `${relationKindLabels[reason.kind]} · ${reason.affectedKey}`)
                .join(' → ')}
            </small>
          </li>
        ))}
      </ul>
      <p className="matter-impact-note">
        变更只把受影响记录标记为待核验；是否改变结论仍需明确决定。
      </p>
    </details>
  );
}
