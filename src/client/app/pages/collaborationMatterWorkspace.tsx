import {
  Alert,
  App as AntdApp,
  Avatar,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Form,
  Input,
  Modal,
  Radio,
  Skeleton,
  Tooltip
} from '@keeco/components/basic';
import {
  BarChart3,
  BellRing,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock,
  Code2,
  FileText,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Package,
  Palette,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Server,
  Sparkles,
  Target,
  Unlink,
  Users
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiProblemCode, createClientIdempotencyKey } from '@keeco/shared/api';
import { CatalogBrowseControls, CatalogViewControls } from '@keeco/components/basic';
import { CatalogItem } from '@keeco/components/advanced';
import type {
  CaptureMatterRequest,
  CollaborationMatterContextItem,
  MatterGoalBindingView,
  MatterRunContextRequest,
  MatterState,
  MatterView,
  CollaborationRunView
} from '@keeco/shared/api';
import {
  useBindMatterGoal,
  useBindCollaborationMatter,
  useMatters,
  useMatterGoalBindings,
  useCollaborationMatterContext,
  useCaptureMatter,
  useUnbindCollaborationMatter
} from '@keeco/shared/hooks';
import './collaborationMatterWorkspace.css';
import './collaborationCatalogList.css';
import { MatterDetails } from './MatterDetails';
import { isCurrentMatterSelection } from './matterRunSelection';
import { matterCaptureDraftKey, readMatterCaptureDraft } from './matterCaptureDraft';

interface CreateMatterFormValues {
  title: string;
  description?: string;
  memory?: string;
  includeGoal?: boolean;
}

type MatterCaptureRun = Pick<CollaborationRunView, 'runId' | 'goal' | 'goalProgress'> &
  Partial<Pick<CollaborationRunView, 'result' | 'status'>>;

function matterCaptureDraft(
  currentRun: MatterCaptureRun,
  existing: Partial<CreateMatterFormValues> = {}
): CreateMatterFormValues {
  const result = currentRun.result;
  const artifact =
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    Array.isArray(result.attachments)
      ? result.attachments[0]
      : undefined;
  const artifactTitle =
    artifact &&
    typeof artifact === 'object' &&
    !Array.isArray(artifact) &&
    typeof artifact.name === 'string'
      ? artifact.name.replace(/\.(docx?|pptx?|xlsx?|pdf|md|txt)$/i, '')
      : '';
  const title =
    currentRun.goal.title.length > 80 && artifactTitle ? artifactTitle : currentRun.goal.title;
  const answer =
    currentRun.status !== 'succeeded'
      ? ''
      : typeof result === 'string'
        ? result
        : result &&
            typeof result === 'object' &&
            !Array.isArray(result) &&
            result.presentation !== 'status' &&
            typeof result.answer === 'string' &&
            currentRun.status === 'succeeded'
          ? result.answer
          : '';
  return {
    title: existing.title || Array.from(title).slice(0, 160).join(''),
    description:
      existing.description ||
      Array.from(
        [
          currentRun.goal.outcome,
          ...currentRun.goal.successCriteria.map((criterion) => `验收标准：${criterion}`)
        ]
          .filter(Boolean)
          .join('\n')
      )
        .slice(0, 1000)
        .join(''),
    memory: existing.memory || Array.from(answer).slice(0, 16384).join('')
  };
}

export function CollaborationMatterWorkspace({
  collaborationId,
  currentUserId,
  tenantId,
  currentRun,
  captureInitially = false,
  detailSelection,
  selectedRunContext,
  onRunContextChange,
  onContinue
}: {
  collaborationId: string;
  currentUserId?: string;
  tenantId?: string;
  captureInitially?: boolean;
  currentRun?: MatterCaptureRun;
  detailSelection?: {
    matterId?: string;
    onChange: (matterId: string | undefined) => void;
  };
  selectedRunContext?: MatterRunContextRequest;
  onRunContextChange?: (context: MatterRunContextRequest | undefined) => void;
  onContinue?: (
    entry: import('@keeco/shared/api').MatterCollaborationEntryView,
    context: MatterRunContextRequest
  ) => void;
}) {
  const { message, modal } = AntdApp.useApp();
  const draftKey = matterCaptureDraftKey(currentUserId, collaborationId, tenantId);
  const [pendingCapture, setPendingCapture] = useState(() => readMatterCaptureDraft(draftKey));
  const [initialDraft] = useState(() =>
    pendingCapture
      ? { ...pendingCapture, includeGoal: Boolean(pendingCapture.goal) }
      : captureInitially && currentRun
        ? matterCaptureDraft(currentRun)
        : undefined
  );
  const [createOpen, setCreateOpen] = useState(Boolean(initialDraft));
  const [bindOpen, setBindOpen] = useState(false);
  const [referenceOnly, setReferenceOnly] = useState(true);
  const [runContextMatter, setRunContextMatter] = useState<MatterView>();
  const [localMatterId, setLocalMatterId] = useState<string>();
  const selectedMatterId = detailSelection ? detailSelection.matterId : localMatterId;
  const setSelectedMatterId = detailSelection?.onChange ?? setLocalMatterId;
  const [captureRunId, setCaptureRunId] = useState(
    pendingCapture?.sourceRunId ?? (captureInitially ? currentRun?.runId : undefined)
  );
  const [creationError, setCreationError] = useState('');
  const submitting = useRef(false);
  const [createForm] = Form.useForm<CreateMatterFormValues>();
  const context = useCollaborationMatterContext(collaborationId, {
    enabled: Boolean(collaborationId)
  });
  const availableMatters = useMatters(100, { enabled: bindOpen });
  const runGoalBindings = useMatterGoalBindings(runContextMatter?.matterId, {
    enabled: Boolean(runContextMatter) && !referenceOnly
  });
  const captureMatter = useCaptureMatter();
  const bindMatter = useBindCollaborationMatter();
  const unbindMatter = useUnbindCollaborationMatter();
  const bindGoal = useBindMatterGoal();
  const boundMatterIds = useMemo(
    () => new Set((context.data?.matters ?? []).map((item) => item.matter.matterId)),
    [context.data?.matters]
  );
  const bindableMatters = useMemo(
    () =>
      (availableMatters.data?.data ?? []).filter(
        (item) =>
          !boundMatterIds.has(item.matterId) &&
          (!currentUserId || item.accountableOwner.id === currentUserId)
      ),
    [availableMatters.data?.data, boundMatterIds, currentUserId]
  );
  const busy = captureMatter.isPending || bindMatter.isPending;
  const selectedMatter = context.data?.matters.find(
    (item) => item.matter.matterId === selectedRunContext?.matterId
  )?.matter;
  const selectionStale = Boolean(
    selectedRunContext &&
    (context.error || !isCurrentMatterSelection(selectedRunContext, selectedMatter))
  );
  const activeRunGoalBindings = useMemo(
    () => (runGoalBindings.data?.data ?? []).filter((item) => item.revision.state === 'active'),
    [runGoalBindings.data?.data]
  );
  const canAdvanceMatter = Boolean(
    runContextMatter &&
    runContextMatter.accountableOwner.id === currentUserId &&
    ['active', 'blocked'].includes(runContextMatter.state)
  );

  async function createAndBind(values: CreateMatterFormValues) {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await persistCreatedMatter(values);
    } finally {
      submitting.current = false;
    }
  }

  async function persistCreatedMatter(values: CreateMatterFormValues) {
    setCreationError('');
    try {
      const progress = currentRun?.goalProgress;
      const request: CaptureMatterRequest = pendingCapture ?? {
        requestKey: createClientIdempotencyKey('matter-capture'),
        collaborationId,
        sourceRunId: captureRunId,
        title: values.title.trim(),
        description: values.description?.trim(),
        memory: values.memory?.trim(),
        ...(values.includeGoal && progress?.sourceRunId && currentRun?.goal.id === progress.id
          ? {
              goal: {
                goalId: progress.id,
                runId: progress.sourceRunId,
                checkpointVersion: progress.version
              }
            }
          : {})
      };
      // Persist before submission: refresh/timeout retries retain the exact body.
      sessionStorage.setItem(draftKey, JSON.stringify(request));
      setPendingCapture(request);
      const saved = await captureMatter.mutateAsync(request);
      sessionStorage.removeItem(draftKey);
      setPendingCapture(undefined);
      createForm.resetFields();
      setCreateOpen(false);
      setCaptureRunId(undefined);
      setSelectedMatterId(saved.matter.matterId);
      void message.success(
        saved.goalOutcome === 'linked'
          ? '事项与目标已保存'
          : saved.goalOutcome === 'evidence'
            ? '事项和成果依据已保存；继续推进前请补充新的目标'
            : '事项已保存，目标待补充'
      );
    } catch (error) {
      setCreationError(readError(error, '保存尚未确认，请重试。'));
      if (
        error instanceof ApiError &&
        (error.status === 400 || apiProblemCode(error) === 'matter_conflict')
      ) {
        sessionStorage.removeItem(draftKey);
        setPendingCapture(undefined);
      }
    }
  }

  function prepareCapture() {
    if (!currentRun || pendingCapture || captureRunId) return;
    createForm.setFieldsValue(matterCaptureDraft(currentRun, createForm.getFieldsValue()));
    setCaptureRunId(currentRun.runId);
  }

  async function bindExisting(item: MatterView) {
    try {
      await bindMatter.mutateAsync({ collaborationId, matterId: item.matterId });
      setBindOpen(false);
      void message.success(`已关联事项“${item.title}”`);
    } catch (error) {
      void message.error(readError(error, '事项关联结果尚未确认，请刷新核对'));
    }
  }

  async function bindCurrentGoal(item: MatterView) {
    const progress = currentRun?.goalProgress;
    if (!currentRun || !progress?.sourceRunId || progress.id !== currentRun.goal.id) return;
    try {
      await bindGoal.mutateAsync({
        matterId: item.matterId,
        goalId: currentRun.goal.id,
        goalRunId: progress.sourceRunId,
        goalCheckpointVersion: progress.version,
        role: 'primary'
      });
      void message.success(`已将目标“${currentRun.goal.title}”精确关联到事项`);
    } catch (error) {
      void message.error(readError(error, '目标关联结果尚未确认，请刷新核对'));
    }
  }

  function selectMatterForNextRun() {
    if (
      !runContextMatter ||
      (!referenceOnly &&
        (!canAdvanceMatter ||
          runGoalBindings.isLoading ||
          runGoalBindings.error ||
          !governableGoalBindings(activeRunGoalBindings)))
    )
      return;
    onRunContextChange?.({ matterId: runContextMatter.matterId, referenceOnly });
    setRunContextMatter(undefined);
    void message.success('已设为当前工作事项，每轮会读取最新内容');
  }

  function openMatterRunSelection(item: MatterView) {
    setReferenceOnly(true);
    setRunContextMatter(item);
  }

  function confirmUnbind(item: MatterView) {
    void modal
      .confirm({
        title: '解除事项关联？',
        content: `只会解除“${item.title}”与当前会话的关联，不会删除事项或会话记录。`,
        okText: '解除关联',
        cancelText: '取消',
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            await unbindMatter.mutateAsync({ collaborationId, matterId: item.matterId });
            if (selectedRunContext?.matterId === item.matterId) onRunContextChange?.(undefined);
            void message.success('已解除关联');
          } catch (error) {
            void message.error(readError(error, '解除关联结果尚未确认，请刷新核对'));
            throw error;
          }
        }
      })
      .then(
        () => undefined,
        () => undefined
      );
  }

  const boundMatters: CollaborationMatterContextItem[] = context.data?.matters ?? [];

  // 看板筛选全部在前端对「已绑定集合」求值：数据范围不变，但视图可控。
  const [workSetOnly, setWorkSetOnly] = useState(false);
  const [stateFilter, setStateFilter] = useState('all');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');

  const boardOwners = useMemo(() => {
    const owners = new Map<string, string>();
    for (const item of boundMatters) {
      owners.set(
        item.matter.accountableOwner.id,
        item.matter.ownerDisplayName || item.matter.accountableOwner.id
      );
    }
    return [...owners.entries()].map(([id, name]) => ({ id, name }));
  }, [boundMatters]);

  const boardTags = useMemo(() => {
    const tags = new Set<string>();
    for (const item of boundMatters) {
      for (const tag of item.matter.workspace?.tags ?? []) tags.add(tag);
    }
    return [...tags].sort();
  }, [boundMatters]);

  const visibleMatters = useMemo(
    () =>
      boundMatters.filter((item) => {
        const matter = item.matter;
        if (workSetOnly && matter.accountableOwner.id !== currentUserId) return false;
        if (stateFilter !== 'all' && matter.state !== stateFilter) return false;
        if (ownerFilter !== 'all' && matter.accountableOwner.id !== ownerFilter) return false;
        if (tagFilter !== 'all' && !(matter.workspace?.tags ?? []).includes(tagFilter)) {
          return false;
        }
        const keyword = query.trim().toLocaleLowerCase();
        if (
          keyword &&
          ![
            matter.title,
            matter.description ?? '',
            matter.ownerDisplayName ?? '',
            ...(matter.workspace?.tags ?? [])
          ].some((value) => value.toLocaleLowerCase().includes(keyword))
        ) {
          return false;
        }
        return true;
      }),
    [boundMatters, workSetOnly, stateFilter, ownerFilter, tagFilter, currentUserId, query]
  );

  // 统计与分组都基于筛选后的集合，保证数字和下面的卡片永远一致。
  const boardStats = useMemo(() => {
    const now = Date.now();
    const recentCutoff = now - 30 * 86400000;
    let needsAction = 0;
    let inProgress = 0;
    let waiting = 0;
    let completed = 0;
    for (const item of visibleMatters) {
      const matter = item.matter;
      const overdue = matter.workspace?.dueAt
        ? new Date(matter.workspace.dueAt).getTime() < now
        : false;
      const pending = (matter.aggregates?.pendingDecisionCount ?? 0) > 0;
      const requiresAction =
        (matter.state === 'active' || matter.state === 'blocked') &&
        matter.accountableOwner.id === currentUserId &&
        (pending || overdue);
      if (matter.state === 'active' && !requiresAction) inProgress += 1;
      if (matter.state === 'blocked' && !requiresAction) waiting += 1;
      const completedAt = new Date(matter.updatedAt ?? '').getTime();
      if (
        matter.state === 'completed' &&
        (Number.isNaN(completedAt) || completedAt >= recentCutoff)
      ) {
        completed += 1;
      }
      if (
        (matter.state === 'active' || matter.state === 'blocked') &&
        matter.accountableOwner.id === currentUserId &&
        (pending || overdue)
      ) {
        needsAction += 1;
      }
    }
    return { needsAction, inProgress, waiting, completed };
  }, [visibleMatters, currentUserId]);

  // Each matter belongs to one section; summary counts use the same classification.
  const boardGroups = useMemo(() => {
    const now = Date.now();
    const groups = [
      { key: 'needs_action', label: '需要我处理' },
      { key: 'in_progress', label: '正在推进' },
      { key: 'waiting', label: '等待中' },
      { key: 'completed', label: '已完成(最近 30 天)' },
      { key: 'other', label: '其他' }
    ].map((group) => ({ ...group, items: [] as CollaborationMatterContextItem[] }));
    const byKey = new Map(groups.map((group) => [group.key, group]));
    for (const item of visibleMatters) {
      const matter = item.matter;
      const overdue = matter.workspace?.dueAt
        ? new Date(matter.workspace.dueAt).getTime() < now
        : false;
      const pending = (matter.aggregates?.pendingDecisionCount ?? 0) > 0;
      let key = 'other';
      if (
        (matter.state === 'active' || matter.state === 'blocked') &&
        matter.accountableOwner.id === currentUserId &&
        (pending || overdue)
      ) {
        key = 'needs_action';
      } else if (matter.state === 'blocked') {
        key = 'waiting';
      } else if (matter.state === 'active') {
        key = 'in_progress';
      } else if (matter.state === 'completed') {
        key = 'completed';
      }
      byKey.get(key)?.items.push(item);
    }
    for (const group of groups) {
      group.items.sort((left, right) =>
        sort === 'name'
          ? left.matter.title.localeCompare(right.matter.title, 'zh-CN')
          : (right.matter.updatedAt ?? '').localeCompare(left.matter.updatedAt ?? '')
      );
    }
    return groups.filter((group) => group.items.length > 0);
  }, [visibleMatters, currentUserId, sort]);

  const filtersActive =
    workSetOnly ||
    stateFilter !== 'all' ||
    ownerFilter !== 'all' ||
    tagFilter !== 'all' ||
    Boolean(query);

  const completedGroup = boardGroups.find((group) => group.key === 'completed');

  // 解除关联后选中项会失效：关掉详情，回到整页列表。
  const seenBoundMatterIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const item of boundMatters) seenBoundMatterIds.current.add(item.matter.matterId);
    if (
      selectedMatterId &&
      seenBoundMatterIds.current.has(selectedMatterId) &&
      !boundMatters.some((item) => item.matter.matterId === selectedMatterId)
    ) {
      setSelectedMatterId(undefined);
    }
  }, [boundMatters, selectedMatterId, setSelectedMatterId]);

  function renderMatterCard(item: CollaborationMatterContextItem) {
    const workspace = item.matter.workspace;
    const aggregates = item.matter.aggregates;
    const dueTime =
      workspace?.dueAt && !Number.isNaN(new Date(workspace.dueAt).getTime())
        ? new Date(workspace.dueAt).getTime()
        : undefined;
    const overdue = dueTime !== undefined && dueTime < Date.now();
    const dueLabel = workspace?.dueAt ? formatMatterDue(workspace.dueAt) : '';
    const priority = workspace?.priority;
    const showPriority = Boolean(priority && priority !== 'normal');
    const tags = workspace?.tags ?? [];
    const members = aggregates?.members ?? [];
    const discussionCount = aggregates?.discussionCount ?? 0;
    const selected = selectedRunContext?.matterId === item.matter.matterId;
    const opened = selectedMatterId === item.matter.matterId;
    const CardIcon = matterCardIcon(item);
    const canBindGoal =
      item.matter.accountableOwner.id === currentUserId &&
      item.purposeReadiness === 'needs_goal' &&
      bindableCurrentGoal(currentRun);
    const menuItems = [
      ...(canBindGoal
        ? [
            {
              key: 'bind-goal',
              label: `关联${currentRun?.goalProgress?.state === 'completed' ? '已完成' : '当前'}目标`,
              icon: <Target size={14} />
            }
          ]
        : []),
      ...(onRunContextChange
        ? [
            {
              key: 'run',
              label: selected
                ? selectionStale
                  ? '更新执行依据'
                  : '不再用于下一轮'
                : item.matter.accountableOwner.id === currentUserId &&
                    item.purposeReadiness === 'ready'
                  ? '用于下一轮执行'
                  : '参考此事项',
              icon: selected ? <CircleCheck size={14} /> : <Play size={14} />
            }
          ]
        : []),
      ...(item.matter.accountableOwner.id === currentUserId
        ? [{ key: 'unbind', label: '解除关联', icon: <Unlink size={14} />, danger: true }]
        : [])
    ];
    return (
      <CatalogItem
        key={item.binding.bindingId}
        className={opened ? 'is-selected' : selected ? 'is-current' : ''}
        ariaLabel={`查看事项 ${item.matter.title}`}
        titleActionLabel={item.matter.title}
        item={{
          title: item.matter.title,
          description: item.matter.description || '暂无事项说明',
          icon: (
            <span className="matter-row-icon" data-tone={matterTone(item)}>
              <CardIcon size={20} />
            </span>
          ),
          source: item.matter.ownerDisplayName || item.matter.accountableOwner.id,
          status: item.matter.state === 'blocked' ? '等待中' : matterStateLabel(item.matter.state),
          tags: [
            ...(showPriority ? [matterPriorityLabel(priority as string)] : []),
            ...(workspace?.external ? ['对外'] : []),
            ...tags
          ],
          meta: (
            <span className="matter-catalog-meta">
              <span className="matter-row-count">
                <MessageSquare size={13} aria-hidden /> {discussionCount}
              </span>
              {dueLabel ? (
                <span className="matter-due" data-overdue={overdue}>
                  <Clock size={13} aria-hidden /> {dueLabel}
                </span>
              ) : null}
              {members.length ? (
                <Avatar.Group size={20} max={{ count: 3 }}>
                  {members.map((member) => (
                    <Tooltip key={member.id} title={`${member.displayName} · ${member.role}`}>
                      <Avatar>{memberInitial(member.displayName)}</Avatar>
                    </Tooltip>
                  ))}
                </Avatar.Group>
              ) : null}
            </span>
          )
        }}
        onOpen={() => setSelectedMatterId(item.matter.matterId)}
        actions={
          <>
            {onRunContextChange ? (
              <Checkbox
                className="matter-row-check"
                checked={selected}
                aria-label={`将 ${item.matter.title} 设为当前工作事项`}
                onChange={() =>
                  selected && !selectionStale
                    ? onRunContextChange(undefined)
                    : openMatterRunSelection(item.matter)
                }
              />
            ) : null}
            <Dropdown
              trigger={['click']}
              menu={{
                items: menuItems,
                onClick: ({ key }) => {
                  if (key === 'bind-goal') void bindCurrentGoal(item.matter);
                  else if (key === 'unbind') confirmUnbind(item.matter);
                  else if (selected && !selectionStale) onRunContextChange?.(undefined);
                  else openMatterRunSelection(item.matter);
                }
              }}
            >
              <button
                type="button"
                className="matter-row-more"
                aria-label={`${item.matter.title} 的更多操作`}
              >
                <MoreHorizontal size={16} aria-hidden />
              </button>
            </Dropdown>
          </>
        }
      />
    );
  }

  const detailPane = selectedMatterId ? (
    <MatterDetails
      key={selectedMatterId}
      matterId={selectedMatterId}
      collaborationId={context.data?.collaborationId}
      currentUserId={currentUserId}
      currentRun={currentRun}
      onContinue={onContinue}
      onBack={() => setSelectedMatterId(undefined)}
      onChanged={() => void context.refetch()}
    />
  ) : null;

  const listPane = context.error ? (
    <div className="agent-home-matter-workspace-error" role="alert">
      <p>暂时无法读取事项。请重试，恢复后再创建或关联。</p>
      <Button icon={<RotateCcw size={14} />} onClick={() => void context.refetch()}>
        重试
      </Button>
    </div>
  ) : boardGroups.length ? (
    <div className="matter-board-groups">
      {boardGroups
        .filter((group) => group.key !== 'completed')
        .map((group) => (
          <section key={group.key} className="matter-board-group" data-group={group.key}>
            <header>
              <strong>
                {group.label}({group.items.length})
              </strong>
            </header>
            <div className="matter-board-cards collaboration-catalog-list" data-layout={layout}>
              {group.items.map(renderMatterCard)}
            </div>
          </section>
        ))}
      {completedGroup ? (
        <details className="matter-board-group matter-board-group-done">
          <summary>
            <ChevronRight size={13} aria-hidden />
            <strong>
              {completedGroup.label} {completedGroup.items.length}
            </strong>
          </summary>
          <div className="matter-board-cards collaboration-catalog-list" data-layout={layout}>
            {completedGroup.items.map(renderMatterCard)}
          </div>
        </details>
      ) : null}
    </div>
  ) : filtersActive ? (
    <div className="agent-home-matter-empty" role="status">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <span>
            <strong>没有符合条件的事项</strong>
            <small>放宽筛选条件后，事项会重新出现在这里。</small>
          </span>
        }
      >
        <Button
          onClick={() => {
            setWorkSetOnly(false);
            setStateFilter('all');
            setOwnerFilter('all');
            setTagFilter('all');
            setQuery('');
          }}
        >
          清除筛选
        </Button>
      </Empty>
    </div>
  ) : (
    <div className="agent-home-matter-empty" role="status">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <span>
            <strong>当前会话未关联事项</strong>
            <small>不必先创建事项；当工作需要跨会话持续、交接或验收时再关联。</small>
          </span>
        }
      />
    </div>
  );

  if (context.isLoading) {
    return (
      <section className="agent-home-matter-workspace" aria-label="关联事项">
        <Skeleton active paragraph={{ rows: 5 }} />
      </section>
    );
  }

  return (
    <section className="agent-home-matter-workspace" aria-label="关联事项">
      <div className={`matter-board${selectedMatterId ? ' is-open' : ''}`}>
        <div className="matter-board-list" aria-label="事项列表">
          <CatalogBrowseControls
            searchLabel="搜索事项"
            searchPlaceholder="搜索事项名称、说明、负责人或标签"
            searchValue={query}
            onSearchChange={setQuery}
            filterLabel="事项范围"
            options={[
              { value: 'all', label: `全部事项（${boundMatters.length}）` },
              {
                value: 'mine',
                label: `我的工作集（${boundMatters.filter((item) => item.matter.accountableOwner.id === currentUserId).length}）`
              }
            ]}
            value={workSetOnly ? 'mine' : 'all'}
            onFilterChange={(value) => setWorkSetOnly(value === 'mine')}
            searchActions={
              <CatalogViewControls
                label="事项"
                sort={sort}
                sortOptions={[
                  { value: 'recent', label: '最近更新' },
                  { value: 'name', label: '按名称' }
                ]}
                onSortChange={setSort}
                layout={layout}
                onLayoutChange={setLayout}
              />
            }
          />
          <div className="matter-board-filters" aria-label="事项筛选">
            <MatterFilterChip
              label="按状态"
              value={stateFilter}
              onChange={setStateFilter}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'draft', label: '草稿' },
                { value: 'active', label: '进行中' },
                { value: 'blocked', label: '受阻' },
                { value: 'completed', label: '已完成' },
                { value: 'cancelled', label: '已取消' }
              ]}
            />
            <MatterFilterChip
              label="按负责人"
              value={ownerFilter}
              onChange={setOwnerFilter}
              options={[
                { value: 'all', label: '全部负责人' },
                ...boardOwners.map((owner) => ({ value: owner.id, label: owner.name }))
              ]}
            />
            <MatterFilterChip
              label="按标签"
              value={tagFilter}
              onChange={setTagFilter}
              options={[
                { value: 'all', label: '全部标签' },
                ...boardTags.map((tag) => ({ value: tag, label: tag }))
              ]}
            />
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'bind', label: '绑定已有事项', icon: <Link2 size={14} /> },
                  ...(filtersActive
                    ? [{ type: 'divider' as const }, { key: 'clear', label: '清除筛选' }]
                    : [])
                ],
                onClick: ({ key }) => {
                  if (key === 'bind') setBindOpen(true);
                  else {
                    setWorkSetOnly(false);
                    setStateFilter('all');
                    setOwnerFilter('all');
                    setTagFilter('all');
                    setQuery('');
                  }
                }
              }}
            >
              <button
                type="button"
                className="matter-board-chip matter-board-more"
                aria-label="更多事项操作"
              >
                <MoreHorizontal size={16} aria-hidden />
              </button>
            </Dropdown>
          </div>

          <div className="matter-board-stats" aria-label="事项概览">
            <div className="matter-board-stat" data-tone="action">
              <span className="matter-board-stat-icon" aria-hidden>
                <BellRing size={15} />
              </span>
              <span className="matter-board-stat-body">
                <span className="matter-board-stat-head">
                  <strong>需要我处理</strong>
                  <b>{boardStats.needsAction}</b>
                </span>
                <small>待确认、待决策</small>
              </span>
            </div>
            <div className="matter-board-stat" data-tone="progress">
              <span className="matter-board-stat-icon" aria-hidden>
                <Play size={15} />
              </span>
              <span className="matter-board-stat-body">
                <span className="matter-board-stat-head">
                  <strong>正在推进</strong>
                  <b>{boardStats.inProgress}</b>
                </span>
                <small>进行中的事项</small>
              </span>
            </div>
            <div className="matter-board-stat" data-tone="waiting">
              <span className="matter-board-stat-icon" aria-hidden>
                <Clock size={15} />
              </span>
              <span className="matter-board-stat-body">
                <span className="matter-board-stat-head">
                  <strong>等待中</strong>
                  <b>{boardStats.waiting}</b>
                </span>
                <small>等待他人或外部</small>
              </span>
            </div>
            <div className="matter-board-stat" data-tone="done">
              <span className="matter-board-stat-icon" aria-hidden>
                <CircleCheck size={15} />
              </span>
              <span className="matter-board-stat-body">
                <span className="matter-board-stat-head">
                  <strong>已完成</strong>
                  <b>{boardStats.completed}</b>
                </span>
                <small>近 30 天完成</small>
              </span>
            </div>
          </div>

          {selectedRunContext ? (
            <div className="agent-home-matter-run-selection" role="status">
              <CircleCheck size={16} aria-hidden />
              <span>
                <strong>
                  {selectionStale ? '事项已变化，请重新选择执行依据' : '当前工作事项'}
                </strong>
                <small>
                  {context.data?.matters.find(
                    (item) => item.matter.matterId === selectedRunContext.matterId
                  )?.matter.title ?? selectedRunContext.matterId}
                  {' · '}
                  {selectedRunContext.referenceOnly ? '参考背景' : '推进目标'}
                </small>
              </span>
              {selectionStale && selectedMatter ? (
                <Button size="small" onClick={() => openMatterRunSelection(selectedMatter)}>
                  重新选择
                </Button>
              ) : null}
              <Button size="small" type="text" onClick={() => onRunContextChange?.(undefined)}>
                取消
              </Button>
            </div>
          ) : null}

          {listPane}

          <button
            type="button"
            className="matter-board-new"
            disabled={Boolean(context.error)}
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={15} aria-hidden />
            新建事项
          </button>
        </div>
        {detailPane ? (
          <aside className="matter-board-detail" role="region" aria-label="事项详情面板">
            {detailPane}
          </aside>
        ) : null}
      </div>

      <Modal
        className="collaboration-experience-modal"
        title="新建事项"
        open={createOpen}
        okText="创建并关联"
        cancelText="取消"
        confirmLoading={busy}
        destroyOnHidden
        onCancel={() => setCreateOpen(false)}
        onOk={() => createForm.submit()}
      >
        <p className="agent-home-matter-modal-note">
          事项独立保存。创建后会与当前会话建立可解除的关联。
        </p>
        {currentRun && !pendingCapture ? (
          <div className="matter-capture-intro" data-captured={Boolean(captureRunId)}>
            <span className="matter-capture-icon">
              <Sparkles size={20} aria-hidden />
            </span>
            <div>
              <strong>{captureRunId ? '已整理好，请核对后保存' : '将本次任务整理为事项'}</strong>
              <p>
                {captureRunId
                  ? '目标、已完成的结论与来源已填入下方，可继续修改。'
                  : '将本轮目标和已完成的结论带入事项，保留来源。'}
              </p>
              <Button disabled={Boolean(captureRunId)} onClick={prepareCapture}>
                从本轮结果整理
              </Button>
            </div>
          </div>
        ) : null}
        {creationError ? <Alert type="error" title={creationError} showIcon /> : null}
        {pendingCapture ? (
          <Alert
            type="info"
            showIcon
            title="已保留这次提交，重试会核对原结果"
            description="刷新后仍可继续重试。事项、关联、记忆和所选目标会一起保存。"
          />
        ) : null}
        <Form
          form={createForm}
          initialValues={initialDraft}
          layout="vertical"
          onFinish={(values) => void createAndBind(values)}
        >
          <Form.Item
            name="title"
            label="事项标题"
            rules={[
              { required: true, whitespace: true, message: '请输入事项标题' },
              { max: 160, message: '标题不超过 160 个字符' }
            ]}
          >
            <Input
              autoFocus
              disabled={Boolean(pendingCapture)}
              placeholder="例如：某批次质量异常临时遏制"
              maxLength={160}
            />
          </Form.Item>
          <Form.Item
            name="description"
            label="事项说明"
            rules={[{ max: 1000, message: '说明不超过 1000 个字符' }]}
          >
            <Input.TextArea
              disabled={Boolean(pendingCapture)}
              placeholder="补充业务背景、时限、边界或验收标准"
              rows={4}
              maxLength={1000}
              showCount
            />
          </Form.Item>
          <Form.Item
            name="memory"
            label="持续记忆"
            rules={[{ max: 16384, message: '记忆不超过 16384 个字符' }]}
          >
            <Input.TextArea
              disabled={Boolean(pendingCapture)}
              rows={5}
              placeholder="核对并保留长期有效的结论、来源与交接要点。可留空，稍后补充。"
              maxLength={16384}
            />
          </Form.Item>
          {pendingCapture?.goal ||
          (currentRun?.goalProgress?.sourceRunId &&
            currentRun.goalProgress.id === currentRun.goal.id) ? (
            <Form.Item name="includeGoal" valuePropName="checked">
              <Checkbox disabled={Boolean(pendingCapture)}>
                {currentRun?.goalProgress?.state === 'completed'
                  ? '保留已完成目标作为成果依据'
                  : '同时关联已核对的当前目标'}
              </Checkbox>
            </Form.Item>
          ) : null}
        </Form>
      </Modal>

      <Modal
        className="collaboration-experience-modal"
        title="绑定已有事项"
        open={bindOpen}
        footer={null}
        destroyOnHidden
        onCancel={() => setBindOpen(false)}
      >
        <p className="agent-home-matter-modal-note">
          关联不会合并两类权限，也不会改变当前会话的成员或能力配置。
        </p>
        {availableMatters.isLoading ? (
          <Skeleton active paragraph={{ rows: 3 }} />
        ) : availableMatters.error ? (
          <div className="agent-home-matter-bind-empty">可用事项暂时无法读取。</div>
        ) : bindableMatters.length ? (
          <div className="agent-home-matter-bind-list">
            {bindableMatters.map((item) => (
              <button
                key={item.matterId}
                type="button"
                disabled={bindMatter.isPending}
                onClick={() => void bindExisting(item)}
              >
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.description || matterKindLabel(item.kind)}</small>
                </span>
                <Link2 size={15} aria-hidden />
              </button>
            ))}
          </div>
        ) : (
          <div className="agent-home-matter-bind-empty">
            没有可绑定的事项。你可以先新建一个事项。
          </div>
        )}
      </Modal>

      <Modal
        className="collaboration-experience-modal"
        title="使用事项"
        open={Boolean(runContextMatter)}
        okText="用于下一轮"
        cancelText="取消"
        confirmLoading={!referenceOnly && runGoalBindings.isLoading}
        okButtonProps={{
          disabled:
            !referenceOnly &&
            (!canAdvanceMatter ||
              runGoalBindings.isLoading ||
              Boolean(runGoalBindings.error) ||
              !governableGoalBindings(activeRunGoalBindings))
        }}
        destroyOnHidden
        onCancel={() => setRunContextMatter(undefined)}
        onOk={selectMatterForNextRun}
      >
        <p className="agent-home-matter-modal-note">
          每轮都会读取事项的最新背景和记忆。选择推进目标时，本轮会继续处理当前目标。
        </p>
        <Radio.Group
          value={referenceOnly}
          onChange={(event) => setReferenceOnly(event.target.value)}
          options={[
            { label: '参考背景', value: true },
            { label: '推进目标', value: false, disabled: !canAdvanceMatter }
          ]}
        />
        {referenceOnly ? (
          <p>将事项的背景、记忆与可核验成果作为本轮参考，无需先关联执行目标。</p>
        ) : runGoalBindings.isLoading ? (
          <Skeleton active paragraph={{ rows: 2 }} />
        ) : runGoalBindings.error ? (
          <div className="agent-home-matter-bind-empty">目标约定暂时无法读取，请稍后重试。</div>
        ) : governableGoalBindings(activeRunGoalBindings) ? (
          <div className="agent-home-matter-run-contracts">
            {activeRunGoalBindings.map((binding) => (
              <div key={binding.bindingId}>
                <Target size={14} aria-hidden />
                <span>
                  <strong>{goalBindingRoleLabel(binding.revision.role)}</strong>
                  <small>当前目标</small>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="agent-home-matter-bind-empty">
            暂时无法继续执行。请确认只有一个主要目标或一个必须目标，目标约定仍有效，且上一轮执行已经结束。已完成的目标可回到事项中验收。
          </div>
        )}
      </Modal>
    </section>
  );
}

function matterStateLabel(state: MatterState): string {
  return (
    {
      draft: '草稿',
      active: '进行中',
      blocked: '受阻',
      completed: '已完成',
      cancelled: '已取消'
    } satisfies Record<MatterState, string>
  )[state];
}

function matterKindLabel(kind: string): string {
  return kind === 'general' ? '通用事项' : kind;
}

const matterPriorityLabels: Record<string, string> = {
  low: '低优先级',
  normal: '普通',
  high: '高优先级',
  urgent: '紧急'
};

function matterPriorityLabel(priority: string): string {
  return matterPriorityLabels[priority] ?? priority;
}

function formatMatterDue(dueAt: string): string {
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return '';
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  const dayAfter = new Date(today.getTime() + 2 * 24 * 60 * 60 * 1000);
  if (date.toDateString() === today.toDateString()) return `今天 ${time}`;
  if (date.toDateString() === tomorrow.toDateString()) return `明天 ${time}`;
  if (date.toDateString() === dayAfter.toDateString()) return `后天 ${time}`;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function MatterFilterChip({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        selectable: true,
        selectedKeys: [value],
        items: options.map((option) => ({ key: option.value, label: option.label })),
        onClick: ({ key }) => onChange(key)
      }}
    >
      <button
        type="button"
        className="matter-board-chip"
        data-active={value !== 'all'}
        aria-label={label}
      >
        {label}
        <ChevronDown size={12} aria-hidden />
      </button>
    </Dropdown>
  );
}

function memberInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 1) : '成';
}

// Card icon and colour are display affordances: they help scanning and never
// encode an execution state. The tag (falling back to the kind) picks the tone.
const matterTones = ['blue', 'green', 'violet', 'orange', 'cyan', 'rose'] as const;

function matterTone(item: CollaborationMatterContextItem): string {
  const key = (item.matter.workspace?.tags?.[0] ?? item.matter.kind ?? '').trim();
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) % 997;
  }
  return matterTones[hash % matterTones.length];
}

function matterCardIcon(item: CollaborationMatterContextItem) {
  const key = (item.matter.workspace?.tags?.[0] ?? item.matter.kind ?? '').toLowerCase();
  if (/产品|product|需求/.test(key)) return Package;
  if (/技术|api|代码|研发/.test(key)) return Code2;
  if (/数据|data|指标/.test(key)) return BarChart3;
  if (/体验|设计|ui|ux/.test(key)) return Palette;
  if (/客户|用户|运营|市场/.test(key)) return Users;
  if (/法务|行政|合规/.test(key)) return Scale;
  if (/运维|infra|部署/.test(key)) return Server;
  return FileText;
}

function readError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function governableGoalBindings(bindings: MatterGoalBindingView[]): boolean {
  if (!bindings.length) return false;
  const primary = bindings.filter((item) => item.revision.role === 'primary').length;
  const required = bindings.filter((item) => item.revision.role === 'required').length;
  if (!(primary === 1 || (primary === 0 && required === 1))) return false;
  const governing = bindings.find(
    (item) => item.revision.role === (primary ? 'primary' : 'required')
  );
  return governing?.progress?.canContinue ?? true;
}

function goalBindingRoleLabel(role: MatterGoalBindingView['revision']['role']): string {
  return (
    {
      primary: '主要目标',
      required: '必须目标',
      supporting: '支持目标',
      observational: '观察目标'
    } satisfies Record<MatterGoalBindingView['revision']['role'], string>
  )[role];
}

function bindableCurrentGoal(
  currentRun: Pick<CollaborationRunView, 'runId' | 'goal' | 'goalProgress'> | undefined
): currentRun is Pick<CollaborationRunView, 'runId' | 'goal'> & {
  goalProgress: NonNullable<CollaborationRunView['goalProgress']>;
} {
  return Boolean(
    currentRun?.goalProgress?.sourceRunId &&
    currentRun.goalProgress.id === currentRun.goal.id &&
    ['active', 'waiting_user', 'paused', 'blocked', 'completed'].includes(
      currentRun.goalProgress.state
    )
  );
}
