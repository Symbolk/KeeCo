import { agentPermissionOptions } from './options';
import './activity.css';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  type UseQueryResult
} from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Dropdown } from '@keeco/components/basic';
import {
  Button,
  ConfirmActionButton,
  ContentState,
  IconButton,
  LoadFailure,
  Select
} from '@keeco/components/basic';
import { ViewTabs } from '@keeco/components/basic/ViewTabs';
import { ListRow, ListToolbar, PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { apiQuery, apiCommand } from '@keeco/shared/api/client';
import { formatDateTime } from '@keeco/shared/dateTime';
import { interfaceCopy as copy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { ArrowLeft, ChevronRight, MoreHorizontal, SlidersHorizontal, X } from 'lucide-react';

export type OperationApproval = 'pending' | 'rejected' | 'allowed' | 'policy' | 'cancelled';
export type OperationReason =
  'mandatory-confirmation' | 'delegation-required' | 'operation-confirmation';
/** One tool call of the selected conversation. The host states facts; this view names them. */
export interface OperationFact {
  id: string;
  runId?: string;
  callId?: string;
  at?: string;
  action: string;
  /** Null when the call left no approval record. */
  approval: OperationApproval | null;
  reason: OperationReason | null;
  outcome: {
    status:
      | 'succeeded'
      | 'completed'
      | 'failed'
      | 'cancelled'
      | 'waiting'
      | 'running'
      | 'unknown'
      | 'superseded';
    summary?: string;
  };
}
interface ActivitySource {
  sessions(
    cursor?: string
  ): Promise<{ sessions: { id: string; title: string }[]; nextCursor?: string }>;
  history(
    sessionId: string,
    before: number | undefined,
    signal: AbortSignal
  ): Promise<{ rows: OperationFact[]; before?: number }>;
  /** Names the host gives its built-in capabilities; the account snapshot is read first. */
  operationName?: (capability: string) => string | undefined;
}
type Tab = 'grants' | 'records';
type GrantState = 'active' | 'revoked' | 'expired' | 'ended';
type Tone = 'warning' | 'error';
type Rule =
  'authority' | 'delegation' | 'mandatory' | 'session-owned' | 'task-grant' | 'mode' | 'review';
const ruleNames: Record<Rule, string> = {
  authority: '资源权限',
  delegation: '需要补充授权',
  mandatory: '强制逐次确认',
  'session-owned': '会话内部操作',
  'task-grant': '已有任务授权',
  mode: '会话权限级别',
  review: '风险审查'
};
/** Rules that follow from the conversation's permission level, shown beside the rule. */
const levelRules: ReadonlySet<Rule> = new Set(['mode', 'review']);
const reasonNames: Record<OperationReason, string> = {
  'mandatory-confirmation': '要求逐次确认',
  'delegation-required': '需要补充授权',
  'operation-confirmation': '操作确认'
};
const approvalNames: Record<OperationApproval, { label: string; tone?: Tone }> = {
  pending: { label: '待确认', tone: 'warning' },
  rejected: { label: '已拒绝', tone: 'error' },
  allowed: { label: '已允许' },
  policy: { label: '按策略放行' },
  cancelled: { label: '已取消' }
};
const verdicts: Record<'allow' | 'ask' | 'deny', { label: string; tone?: Tone }> = {
  allow: { label: '自动放行' },
  ask: { label: '要求确认', tone: 'warning' },
  deny: { label: '拒绝执行', tone: 'error' }
};
const outcomeNames: Record<OperationFact['outcome']['status'], string> = {
  succeeded: '调用成功',
  completed: '调用完成',
  failed: '调用失败',
  cancelled: '已取消',
  waiting: '等待处理',
  running: '进行中',
  unknown: '结果未知',
  superseded: '已被替代'
};
const outcomeTones: Partial<Record<OperationFact['outcome']['status'], Tone>> = {
  failed: 'error',
  waiting: 'warning',
  unknown: 'warning'
};
const usageNames: Record<string, string> = {
  'task-full-access': '任务的完全访问授权',
  'application-declaration': '插件声明'
};
const stateNames: Record<GrantState, string> = {
  active: '生效中',
  revoked: '已撤销',
  expired: '已到期',
  ended: '已随任务结束'
};
const documentNames: Record<string, string> = {
  pptx: '演示文稿',
  docx: '文档',
  xlsx: '表格'
};
interface JournalRow {
  id: string;
  runId: string;
  sessionId: string | null;
  callId: string;
  capability: string;
  executorKey: string;
  mode: import('@keeco/contracts').ToolApprovalMode;
  rule: Rule;
  decision: 'allow' | 'ask' | 'deny';
  createdAt: string;
}
interface Delegation {
  id: string;
  capability: string;
  scopeKind: 'folder-read' | 'consultation' | 'operation';
  runId: string;
  sessionId: string | null;
  sourceCallId: string;
  status: string;
  revokedAt: string | null;
  expiresAt: string | null;
}
interface StandingGrant {
  id: string;
  capability: string;
  executorKey: string;
  revision: number;
  revokedAt: string | null;
}
interface DocumentGrant {
  id: string;
  title: string;
  format: string;
  expiresAt: string;
  revokedAt: string | null;
}
interface UsageRecord {
  id: string;
  runId: string;
  callId: string;
  capability: string;
  executorKey: string;
  basis: string;
  createdAt: string;
}
interface AccountAccess {
  capabilities: { id: string; title: string }[];
  executorNames: Record<string, string>;
  taskDelegations?: Delegation[];
  taskConfirmations?: DocumentGrant[];
  grants: StandingGrant[];
  records: UsageRecord[];
}
type Access = UseQueryResult<AccountAccess>;
type Titles = ReadonlyMap<string, string>;

/** Journal rows carry the bare call id; conversation calls may be prefixed with their kind. */
function callKey(runId: string | undefined, callId: string | undefined) {
  return runId && callId ? `${runId}|${callId.replace(/^tool:/, '')}` : '';
}
function sessionPath(sessionId: string) {
  return '/session/' + encodeURIComponent(sessionId);
}
function instant(at: string | null) {
  const value = at ? Date.parse(at) : 0;
  return Number.isFinite(value) ? value : 0;
}
function capabilityTitle(
  access: AccountAccess | undefined,
  operationName: ActivitySource['operationName'],
  id: string
) {
  return access?.capabilities.find((entry) => entry.id === id)?.title ?? operationName?.(id);
}

export default function PermissionActivity(props: ActivitySource) {
  const { user } = useAuth();
  const subject = authSubjectId(user);
  return (
    <ProPageContainer
      className="permission-activity"
      title={false}
      breadcrumbRender={false}
      scrollable
    >
      <PageHeader leading={<PermissionBack />} title={copy('权限许可')} />
      {subject ? (
        <Activity key={subject} {...props} subject={subject} />
      ) : (
        <ContentState title={copy('请先登录')} />
      )}
    </ProPageContainer>
  );
}

/**
 * Returns the way the reader came: the conversation or plugin detail recorded by the link,
 * the previous page, or the catalog that lists the plugin when the page was opened directly.
 */
function PermissionBack() {
  const location = useLocation();
  const navigate = useNavigate();
  const origin = location.state?.marketReturnTo;
  const fromConversation =
    typeof origin?.pathname === 'string' && /^\/session\/[^/]+$/.test(origin.pathname);
  // Only pages of this application are followed back to.
  const hasOrigin =
    typeof origin?.pathname === 'string' &&
    !origin.pathname.includes('..') &&
    (origin.pathname.startsWith('/market/') || fromConversation);
  return (
    <Button
      icon={<ArrowLeft size={17} />}
      aria-label={copy(hasOrigin ? (fromConversation ? '返回会话' : '返回目录') : '返回')}
      onClick={() => {
        if (hasOrigin)
          navigate(
            { pathname: origin.pathname, search: origin.search },
            { replace: true, state: origin.state }
          );
        // A page opened directly has nothing behind it in its own tab.
        else if (location.key === 'default') navigate('/market/plugins', { replace: true });
        else navigate(-1);
      }}
    />
  );
}

function Activity({
  sessions,
  history,
  operationName,
  subject
}: ActivitySource & { subject: string }) {
  const language = useInterfaceLanguage();
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('tab');
  // A conversation link from the composer opens that conversation's records.
  const sessionFilter = params.get('session') ?? '';
  const tab: Tab =
    requestedTab === 'grants' || requestedTab === 'records'
      ? requestedTab
      : sessionFilter
        ? 'records'
        : 'grants';
  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes))
          if (value === null) next.delete(key);
          else next.set(key, value);
        return next;
      },
      { replace: true }
    );
  const list = useInfiniteQuery({
    queryKey: ['permission-sessions', subject],
    queryFn: ({ pageParam }) => sessions(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor
  });
  const operations = useInfiniteQuery({
    queryKey: ['permission-history', subject, sessionFilter],
    enabled: tab === 'records' && !!sessionFilter,
    queryFn: ({ pageParam, signal }) => history(sessionFilter, pageParam, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.before
  });
  const access = useQuery({
    queryKey: ['permission-account', subject],
    queryFn: ({ signal }) =>
      apiQuery<AccountAccess>('/api/v1/account/capability-authorizations', {
        signal,
        query: { scope: 'system' }
      })
  });
  const journal = useInfiniteQuery({
    queryKey: ['permission-decisions', subject, sessionFilter],
    enabled: tab === 'records',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      apiQuery<{ rows: JournalRow[]; nextCursor: string | null }>(
        '/api/v1/account/permission-decisions',
        {
          signal,
          query: {
            ...(sessionFilter ? { sessionId: sessionFilter } : {}),
            before: pageParam
          }
        }
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined
  });
  const revokeTask = useMutation({
    mutationFn: ({ id, sourceCallId }: { id: string; sourceCallId?: string }) =>
      sourceCallId
        ? apiCommand('/api/v1/account/task-delegations/' + encodeURIComponent(id) + '/revoke', {
            sourceCallId
          })
        : apiCommand(
            '/api/v1/account/office-task-authorizations/' + encodeURIComponent(id) + '/revoke',
            {}
          ),
    onSettled: () => access.refetch()
  });
  const revoke = useMutation({
    mutationFn: (grant: StandingGrant) =>
      apiCommand(
        '/api/v1/account/capability-authorizations/' + encodeURIComponent(grant.id) + '/revoke',
        { revision: grant.revision }
      ),
    onSettled: () => access.refetch()
  });
  const titles = useMemo(() => {
    const titles = new Map<string, string>();
    for (const page of list.data?.pages ?? [])
      for (const item of page.sessions) titles.set(item.id, item.title);
    return titles;
  }, [list.data]);
  const decisions = journal.data?.pages.flatMap((page) => page.rows) ?? [];
  const calls = operations.data?.pages.flatMap((page) => page.rows) ?? [];
  // Titles come from the conversation roster; keep reading it while a referenced conversation is missing.
  const missingTitles = useMemo(() => {
    const wanted = new Set<string>();
    if (sessionFilter) wanted.add(sessionFilter);
    for (const grant of access.data?.taskDelegations ?? [])
      if (grant.sessionId) wanted.add(grant.sessionId);
    if (tab === 'records')
      for (const row of decisions) if (row.sessionId) wanted.add(row.sessionId);
    return [...wanted].some((id) => !titles.has(id));
  }, [sessionFilter, access.data, tab, decisions, titles]);
  const rosterPages = list.data?.pages.length ?? 0;
  useEffect(() => {
    if (
      missingTitles &&
      list.hasNextPage &&
      !list.isFetching &&
      !list.isFetchNextPageError &&
      rosterPages < 10
    )
      void list.fetchNextPage();
  }, [
    missingTitles,
    list.hasNextPage,
    list.isFetching,
    list.isFetchNextPageError,
    rosterPages,
    list.fetchNextPage
  ]);
  const sessionOptions = useMemo(
    () => {
      const options = list.data?.pages.flatMap((page) =>
        page.sessions.map((item) => ({ value: item.id, label: item.title || copy('会话') }))
      );
      if (sessionFilter && !options?.some((item) => item.value === sessionFilter))
        options?.push({ value: sessionFilter, label: titles.get(sessionFilter) || copy('会话') });
      return [{ value: '', label: copy('全部会话') }, ...(options ?? [])];
    },
    // Labels follow the interface language as well as the roster.
    [list.data, sessionFilter, titles]
  );
  const failed = journal.isError || operations.isError;
  const [view, setView] = useState<'active' | 'inactive'>('active');
  // Expiry is compared once per visit so a list does not change while it is read.
  const [now] = useState(() => Date.now());
  const summary = useMemo(
    () => summarizeGrants(access.data, titles, operationName, now),
    // Names follow the loaded snapshot, the roster and the interface language.
    [access.data, titles, operationName, now, language]
  );
  // The filter only separates what is held from what has lapsed once both exist.
  const filterable = summary.active > 0 && summary.inactive > 0;
  const shown: GrantView = filterable ? view : summary.inactive ? 'inactive' : 'all';

  return (
    <>
      {/* Tags on the left and the view's filter on the right, as on the task directory. */}
      <ListToolbar
        actions={
          tab === 'grants' ? (
            filterable && (
              <Select
                aria-label={copy('授权状态')}
                variant="borderless"
                popupMatchSelectWidth={false}
                prefix={<SlidersHorizontal size={15} aria-hidden />}
                value={view}
                onChange={(next: 'active' | 'inactive') => setView(next)}
                options={[
                  { value: 'active', label: `${copy('生效中')} ${summary.active}` },
                  { value: 'inactive', label: `${copy('不再生效')} ${summary.inactive}` }
                ]}
              />
            )
          ) : (
            <Select
              aria-label={copy('选择会话')}
              className="permission-session-picker"
              showSearch
              optionFilterProp="label"
              value={sessionFilter}
              options={sessionOptions}
              onChange={(id) => update({ tab: 'records', session: id || null })}
            />
          )
        }
      >
        <ViewTabs
          id="permission-activity"
          appearance="pills"
          value={tab}
          onChange={(next) => update({ tab: next })}
          label={copy('视图')}
          items={[
            { key: 'grants', label: copy('授权') },
            { key: 'records', label: copy('记录') }
          ]}
        />
      </ListToolbar>
      <div
        role="tabpanel"
        id={`permission-activity-${tab}`}
        aria-labelledby={`permission-activity-${tab}-tab`}
      >
        {list.isError && <LoadFailure title={copy('会话列表读取失败')} onRetry={list.refetch} />}
        {tab === 'grants' ? (
          <Grants
            access={access}
            summary={summary}
            shown={shown}
            busy={revoke.isPending || revokeTask.isPending}
            revokeStanding={revoke.mutateAsync}
            revokeDelegations={async (grants: Delegation[]) => {
              for (const grant of grants) await revokeTask.mutateAsync(grant);
            }}
            revokeDocument={(id) => revokeTask.mutateAsync({ id })}
          />
        ) : (
          <Records
            sessionFilter={sessionFilter}
            access={access}
            titles={titles}
            operationName={operationName}
            decisions={decisions}
            calls={calls}
            pending={journal.isPending || (!!sessionFilter && operations.isPending)}
            failed={failed}
            failure={
              <>
                {journal.isError && (
                  <LoadFailure title={copy('决策记录读取失败')} onRetry={journal.refetch} />
                )}
                {operations.isError && (
                  <LoadFailure title={copy('会话记录读取失败')} onRetry={operations.refetch} />
                )}
              </>
            }
            more={() =>
              Promise.all(
                [
                  journal.hasNextPage && journal.fetchNextPage(),
                  operations.hasNextPage && operations.fetchNextPage()
                ].filter(Boolean)
              )
            }
            hasMore={journal.hasNextPage || operations.hasNextPage}
            loadingMore={journal.isFetchingNextPage || operations.isFetchingNextPage}
          />
        )}
      </div>
    </>
  );
}

interface Held {
  key: string;
  label: string;
  state: GrantState;
  delegations: Delegation[];
}
interface TaskGrants {
  key: string;
  sessionId: string | null;
  title: string;
  held: Held[];
}
const activeLast: Record<GrantState, number> = { revoked: 0, ended: 0, expired: 1, active: 2 };
/** Delegations a running task can still use; only these are worth releasing. */
const inEffect = (delegations: Delegation[]) =>
  delegations.filter((grant) => grant.status === 'running');
type GrantView = 'active' | 'inactive' | 'all';

/** Grants grouped the way the reader holds them: standing, per conversation and per document task. */
function summarizeGrants(
  data: AccountAccess | undefined,
  titles: Titles,
  operationName: ActivitySource['operationName'],
  now: number
) {
  // A standing grant never expires.
  const stateOf = (grant: { revokedAt: string | null; expiresAt?: string | null }): GrantState =>
    grant.revokedAt
      ? 'revoked'
      : grant.expiresAt && Date.parse(grant.expiresAt) <= now
        ? 'expired'
        : 'active';
  // A task authorization belongs to one task: the module matches it against that run alone,
  // so it is in effect only while that task is still running.
  const delegationState = (grant: Delegation): GrantState =>
    grant.revokedAt
      ? 'revoked'
      : grant.expiresAt && Date.parse(grant.expiresAt) <= now
        ? 'expired'
        : grant.status === 'running'
          ? 'active'
          : 'ended';
  const standing = (data?.grants ?? []).map((grant) => ({
    grant,
    name: capabilityTitle(data, operationName, grant.capability) ?? copy('插件操作'),
    // The identifier stays reachable on hover only when no name could be found.
    unnamed: !capabilityTitle(data, operationName, grant.capability),
    executor: data?.executorNames[grant.executorKey],
    state: stateOf(grant)
  }));
  const documents = (data?.taskConfirmations ?? []).map((grant) => ({
    grant,
    name: grant.title,
    detail: documentNames[grant.format] ? copy(documentNames[grant.format]) : undefined,
    state: stateOf(grant)
  }));
  const grouped = new Map<string, { sessionId: string | null; delegations: Delegation[] }>();
  // The host lists the newest delegation first, so groups keep that order.
  for (const grant of data?.taskDelegations ?? []) {
    const key = grant.sessionId ?? 'run:' + grant.runId;
    const group = grouped.get(key) ?? { sessionId: grant.sessionId, delegations: [] };
    group.delegations.push(grant);
    grouped.set(key, group);
  }
  const tasks: TaskGrants[] = [...grouped].map(([key, group]) => {
    // Later tasks of the same conversation repeat a capability; one chip stands for all of them.
    const held = new Map<string, Held>();
    for (const grant of group.delegations) {
      const label =
        grant.scopeKind === 'folder-read'
          ? copy('读取本任务的项目文件')
          : grant.scopeKind === 'consultation'
            ? copy('交给本次选定的能力处理')
            : (capabilityTitle(data, operationName, grant.capability) ?? copy('插件操作'));
      const state = delegationState(grant);
      const merged = held.get(label);
      if (merged) {
        merged.delegations.push(grant);
        merged.state = activeLast[state] > activeLast[merged.state] ? state : merged.state;
      } else held.set(label, { key: label, label, state, delegations: [grant] });
    }
    return {
      key,
      sessionId: group.sessionId,
      title: (group.sessionId && titles.get(group.sessionId)) || copy('会话'),
      held: [...held.values()].sort((a, b) => activeLast[a.state] - activeLast[b.state])
    };
  });
  const states = [
    ...standing.map((row) => row.state),
    ...documents.map((row) => row.state),
    ...tasks.flatMap((task) => task.held.map((row) => row.state))
  ];
  return {
    standing,
    documents,
    tasks,
    active: states.filter((state) => state === 'active').length,
    inactive: states.filter((state) => state !== 'active').length
  };
}
type GrantSummary = ReturnType<typeof summarizeGrants>;

function Grants({
  access,
  summary,
  shown,
  busy,
  revokeStanding,
  revokeDelegations,
  revokeDocument
}: {
  access: Access;
  summary: GrantSummary;
  shown: GrantView;
  busy: boolean;
  revokeStanding: (grant: StandingGrant) => Promise<unknown>;
  revokeDelegations: (grants: Delegation[]) => Promise<unknown>;
  revokeDocument: (id: string) => Promise<unknown>;
}) {
  const { standing, documents, tasks } = summary;
  const matches = (state: GrantState) =>
    shown === 'all' || (shown === 'active') === (state === 'active');
  const rows = {
    standing: standing.filter((row) => matches(row.state)),
    tasks: tasks.filter((task) => task.held.some((row) => matches(row.state))),
    documents: documents.filter((row) => matches(row.state))
  };
  if (access.isPending && !access.data) return <ContentState busy title={copy('正在读取授权…')} />;
  if (access.isError)
    return <LoadFailure title={copy('授权记录读取失败')} onRetry={access.refetch} />;
  if (!access.data) return null;
  if (!standing.length && !tasks.length && !documents.length)
    return <ContentState title={copy('暂无授权')} />;
  const consequence = copy('撤销后，这项操作需要重新征得你的同意。');
  return (
    <>
      {!rows.standing.length && !rows.tasks.length && !rows.documents.length && (
        <ContentState
          title={shown === 'active' ? copy('没有生效中的授权') : copy('没有不再生效的授权')}
        />
      )}
      {rows.standing.length > 0 && (
        <section className="permission-grant-section" aria-label={copy('长期授权')}>
          <h2>{copy('长期授权')}</h2>
          <ul className="permission-grant-list">
            {rows.standing.map(({ grant, name, state, unnamed, executor }) => (
              <ListRow
                key={grant.id}
                className="permission-grant-row"
                actions={
                  state === 'active' ? (
                    <RevokeMenu
                      busy={busy}
                      label={copy('撤销授权')}
                      title={copy('撤销「{{name}}」的授权？', { name })}
                      confirmLabel={copy('撤销授权')}
                      content={consequence}
                      onConfirm={() => revokeStanding(grant)}
                    />
                  ) : (
                    <span className="permission-grant-state">{copy(stateNames[state])}</span>
                  )
                }
              >
                <span className="permission-grant-copy">
                  <strong title={unnamed ? grant.capability : undefined}>{name}</strong>
                  {executor && <small>{executor}</small>}
                </span>
              </ListRow>
            ))}
          </ul>
        </section>
      )}
      {rows.tasks.length > 0 && (
        <section className="permission-grant-section" aria-label={copy('任务授权')}>
          <h2>{copy('任务授权')}</h2>
          <ul className="permission-grant-list">
            {rows.tasks.map((task) => {
              const held = task.held.filter((row) => matches(row.state));
              const activeHeld = held.filter((row) => row.state === 'active');
              return (
                <ListRow
                  key={task.key}
                  className="permission-grant-row"
                  actions={
                    <>
                      {activeHeld.length > 1 && (
                        <RevokeMenu
                          busy={busy}
                          label={copy('撤销全部授权')}
                          title={copy('撤销「{{name}}」的全部授权？', { name: task.title })}
                          confirmLabel={copy('撤销全部')}
                          content={
                            <>
                              <ul className="permission-revoke-list">
                                {activeHeld.map((row) => (
                                  <li key={row.key}>{row.label}</li>
                                ))}
                              </ul>
                              {copy('撤销后，这些操作需要重新征得你的同意。')}
                            </>
                          }
                          onConfirm={() =>
                            revokeDelegations(
                              activeHeld.flatMap((row) => inEffect(row.delegations))
                            )
                          }
                        />
                      )}
                      {task.sessionId && (
                        <Link
                          className="permission-grant-open"
                          to={sessionPath(task.sessionId)}
                          aria-label={copy('打开会话')}
                        >
                          <ChevronRight size={16} aria-hidden />
                        </Link>
                      )}
                    </>
                  }
                >
                  <span className="permission-grant-copy permission-grant-task">
                    <strong>{task.title}</strong>
                    <span className="permission-grant-chips">
                      {held.map((row) =>
                        row.state === 'active' ? (
                          <span key={row.key} className="permission-grant-chip" data-state="active">
                            {row.label}
                            <ConfirmActionButton
                              disabled={busy}
                              renderTrigger={(ask) => (
                                <IconButton
                                  size="small"
                                  className="permission-grant-chip-remove"
                                  label={copy('撤销「{{name}}」', { name: row.label })}
                                  icon={<X size={14} aria-hidden />}
                                  onClick={ask}
                                />
                              )}
                              confirmTitle={copy('撤销「{{name}}」？', { name: row.label })}
                              confirmLabel={copy('撤销授权')}
                              confirmContent={consequence}
                              describeError={() => copy('撤销未确认，请核对最新状态。')}
                              onConfirm={() => revokeDelegations(inEffect(row.delegations))}
                            />
                          </span>
                        ) : (
                          <span
                            key={row.key}
                            className="permission-grant-chip"
                            data-state="inactive"
                            title={copy(stateNames[row.state])}
                          >
                            {row.label}
                          </span>
                        )
                      )}
                    </span>
                  </span>
                </ListRow>
              );
            })}
          </ul>
        </section>
      )}
      {rows.documents.length > 0 && (
        <section className="permission-grant-section" aria-label={copy('文档任务')}>
          <h2>{copy('文档任务')}</h2>
          <ul className="permission-grant-list">
            {rows.documents.map(({ grant, name, detail, state }) => (
              <ListRow
                key={grant.id}
                className="permission-grant-row"
                actions={
                  state === 'active' ? (
                    <RevokeMenu
                      busy={busy}
                      label={copy('撤销授权')}
                      title={copy('撤销「{{name}}」的授权？', { name })}
                      confirmLabel={copy('撤销授权')}
                      content={consequence}
                      onConfirm={() => revokeDocument(grant.id)}
                    />
                  ) : (
                    <span className="permission-grant-state">{copy(stateNames[state])}</span>
                  )
                }
              >
                <span className="permission-grant-copy">
                  <strong>{name}</strong>
                  {detail && <small>{detail}</small>}
                </span>
              </ListRow>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Revoking sits behind the row's overflow menu; the shared confirm dialog owns the execution. */
function RevokeMenu({
  busy,
  label,
  title,
  confirmLabel,
  content,
  onConfirm
}: {
  busy: boolean;
  label: string;
  title: string;
  confirmLabel: string;
  content: ReactNode;
  onConfirm: () => Promise<unknown>;
}) {
  return (
    <ConfirmActionButton
      disabled={busy}
      renderTrigger={(ask) => (
        <Dropdown
          trigger={['click']}
          menu={{
            items: [{ key: 'revoke', label, danger: true }],
            onClick: ({ domEvent }) => {
              domEvent.stopPropagation();
              ask();
            }
          }}
        >
          <IconButton label={copy('更多操作')} icon={<MoreHorizontal size={16} aria-hidden />} />
        </Dropdown>
      )}
      confirmTitle={title}
      confirmLabel={confirmLabel}
      confirmContent={content}
      describeError={() => copy('撤销未确认，请核对最新状态。')}
      onConfirm={onConfirm}
    />
  );
}

interface RecordRow {
  id: string;
  at: string | null;
  action: string;
  conversation: string | null;
  basis: string | null;
  /** The permission level a level-based rule followed. */
  detail?: string;
  /** What let the call through, oldest first; a call that was asked about lists each step. */
  decisions: { label: string; tone?: Tone }[];
  outcome: { label: string; summary?: string; tone?: Tone } | null;
  executor?: string;
}

function Records({
  sessionFilter,
  access,
  titles,
  operationName,
  decisions,
  calls,
  pending,
  failed,
  failure,
  more,
  hasMore,
  loadingMore
}: {
  sessionFilter: string;
  access: Access;
  titles: Titles;
  operationName: ActivitySource['operationName'];
  decisions: JournalRow[];
  calls: OperationFact[];
  pending: boolean;
  failed: boolean;
  failure: ReactNode;
  more: () => Promise<unknown>;
  hasMore: boolean;
  loadingMore: boolean;
}) {
  const language = useInterfaceLanguage();
  const data = access.data;
  const rows = useMemo(() => {
    // Every decision is one row. A conversation call of the same identity adds the label,
    // the human's approval and the result; a usage record names the grant an otherwise
    // unexplained call used.
    const rows = new Map<string, RecordRow>();
    const byCall = new Map<string, string>();
    const usage = new Map<string, UsageRecord>();
    for (const record of data?.records ?? []) {
      const key = callKey(record.runId, record.callId);
      if (key && !usage.has(key)) usage.set(key, record);
    }
    for (const row of decisions) {
      const id = 'decision:' + row.id;
      const key = callKey(row.runId, row.callId);
      // The journal keeps one entry per check of a call. An operation that was asked
      // about and then allowed appears twice: the newest entry names the final basis
      // and the earlier ones stay as steps of the same call, dated by the first check.
      const later = key ? byCall.get(key) : undefined;
      const steps = later ? rows.get(later) : undefined;
      if (steps) {
        rows.set(later!, {
          ...steps,
          at: row.createdAt,
          decisions: [verdicts[row.decision], ...steps.decisions]
        });
        continue;
      }
      rows.set(id, {
        id,
        at: row.createdAt,
        action: capabilityTitle(data, operationName, row.capability) ?? copy('插件操作'),
        conversation: row.sessionId,
        basis: copy(ruleNames[row.rule]),
        detail: levelRules.has(row.rule)
          ? copy(agentPermissionOptions.find((option) => option.value === row.mode)?.label ?? '')
          : undefined,
        decisions: [verdicts[row.decision]],
        outcome: null,
        executor: data?.executorNames[row.executorKey]
      });
      if (key) byCall.set(key, id);
    }
    // A usage record names no conversation, so it stands alone only across every conversation.
    if (!sessionFilter)
      for (const [key, record] of usage)
        if (!byCall.has(key)) {
          const id = 'usage:' + record.id;
          rows.set(id, {
            id,
            at: record.createdAt,
            action: capabilityTitle(data, operationName, record.capability) ?? copy('插件操作'),
            conversation: null,
            basis: copy(usageNames[record.basis] ?? ''),
            decisions: [verdicts.allow],
            outcome: null,
            executor: data?.executorNames[record.executorKey]
          });
          byCall.set(key, id);
        }
    for (const call of calls) {
      const outcome = {
        label: copy(outcomeNames[call.outcome.status] ?? ''),
        summary: call.outcome.summary,
        tone: outcomeTones[call.outcome.status]
      };
      const decision = call.approval ? [approvalNames[call.approval]] : [];
      const key = callKey(call.runId, call.callId);
      const existing = key ? byCall.get(key) : undefined;
      const current = existing ? rows.get(existing) : undefined;
      if (current) {
        rows.set(existing!, {
          ...current,
          at: call.at ?? current.at,
          action: call.action,
          // A call that raised no approval card keeps the decision the journal recorded.
          decisions: decision.length ? decision : current.decisions,
          outcome
        });
      } else {
        const id = 'call:' + call.id;
        const record = key ? usage.get(key) : undefined;
        rows.set(id, {
          id,
          at: call.at ?? null,
          action: call.action,
          conversation: sessionFilter || null,
          basis: record
            ? copy(usageNames[record.basis] ?? '')
            : call.reason
              ? copy(reasonNames[call.reason])
              : null,
          decisions: decision,
          outcome
        });
      }
    }
    // Newest first; calls that recorded no time follow the dated ones.
    return [...rows.values()].sort((a, b) => instant(b.at) - instant(a.at));
    // Row names follow the interface language as well as the loaded facts.
  }, [data, decisions, calls, sessionFilter, operationName, language]);
  // The reader's own assistant is the same on every row until another one appears.
  const executors = new Set(rows.flatMap((row) => (row.executor ? [row.executor] : [])));
  return (
    <>
      {failure}
      {pending && !rows.length ? (
        <ContentState busy title={copy('正在读取记录…')} />
      ) : rows.length > 0 ? (
        <table className="permission-records">
          <thead>
            <tr>
              <th scope="col">{copy('时间')}</th>
              <th scope="col">{copy('操作')}</th>
              <th scope="col">{copy('依据')}</th>
              <th scope="col">{copy('决定')}</th>
              {sessionFilter ? (
                <th scope="col">{copy('结果')}</th>
              ) : (
                <th scope="col">{copy('会话')}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="permission-records-time">{row.at ? formatDateTime(row.at) : '—'}</td>
                <td className="permission-records-action">
                  <span>{row.action}</span>
                  {executors.size > 1 && row.executor && <small>{row.executor}</small>}
                </td>
                <td data-label={copy('依据')} className="permission-records-basis">
                  <span>{row.basis || '—'}</span>
                  {row.basis && row.detail && <small>{row.detail}</small>}
                </td>
                <td
                  data-label={copy('决定')}
                  data-tone={row.decisions.find((step) => step.tone)?.tone}
                  className="permission-records-decision"
                >
                  {row.decisions.length ? (
                    <span>{row.decisions.map((step) => copy(step.label)).join(' → ')}</span>
                  ) : (
                    '—'
                  )}
                </td>
                {sessionFilter ? (
                  <td
                    data-label={copy('结果')}
                    data-tone={row.outcome?.tone}
                    className="permission-records-outcome"
                  >
                    {row.outcome ? (
                      <>
                        <span>{row.outcome.label}</span>
                        {row.outcome.summary && (
                          <small title={row.outcome.summary}>{row.outcome.summary}</small>
                        )}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                ) : (
                  <td className="permission-records-session">
                    {row.conversation ? (
                      <Link to={sessionPath(row.conversation)}>
                        {(row.conversation && titles.get(row.conversation)) || copy('会话')}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !failed && <ContentState title={copy('暂无记录')} />
      )}
      {hasMore && (
        <div className="permission-records-more">
          <Button disabled={loadingMore} onClick={() => void more()}>
            {copy('更早的记录')}
          </Button>
        </div>
      )}
    </>
  );
}
