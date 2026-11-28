import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import { ContentState } from '@keeco/components/basic/ContentState';
import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Space,
  Tag,
  Form,
  Grid,
  Input,
  Select,
  DatePicker,
  Table,
  Descriptions,
  InlineTabs
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { PageHeader } from '@keeco/components/advanced/PageSkeletons';
import { apiGet, ApiError } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { rebaseAdminHref, useAdminRouteQuery } from '../../../routing';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import './SessionMonitorPage.css';
import type { SessionMonitorRun } from './useSessionMonitorRuns';
import { SessionTraceReading } from './sessionTraceReading';

import { presentMonitorEvent, states, type MonitorEvent } from './sessionMonitorEvents';
const base = '/api/v1/observability/sessions';
interface EventPage {
  title: string;
  session?: EnterpriseSession;
  contentAccess?: boolean;
  reset: boolean;
  cursor: string;
  events: MonitorEvent[];
}
function SessionEvents({ id, tid }: { id: string; tid: string }) {
  const [events, setEvents] = useState<MonitorEvent[]>([]);
  const [params, setParams] = useSearchParams();
  const { pathname, state } = useLocation();
  const [title, setTitle] = useState('');
  const [session, setSession] = useState<EnterpriseSession>();
  const [contentAccess, setContentAccess] = useState(false);
  const tab = params.get('view') === 'authorizations' ? 'authorizations' : 'events';
  const setTab = (view: string, runId?: string, callId?: string) => {
    const q = new URLSearchParams(params);
    q.set('view', view);
    q.delete('approvalRun');
    q.delete('approvalCall');
    if (runId && callId) {
      q.set('approvalRun', runId);
      q.set('approvalCall', callId);
    }
    q.delete('authorizationPage');
    setParams(q, { state });
  };
  const [important, setImportant] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lastRead, setLastRead] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  pausedRef.current = paused;
  useEffect(() => {
    const controller = new AbortController();
    let cursor = '';
    const schedule = (delay: number) => {
      if (pausedRef.current) return;
      timerRef.current = setTimeout(read, delay);
    };
    setError('');
    setLoading(true);
    async function read() {
      try {
        const page = await apiGet<EventPage>(base + '/' + encodeURIComponent(id) + '/events', {
          query: { tenantId: tid, ...(cursor ? { cursor } : {}) },
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        setLastRead(new Date().toISOString());
        setTitle(page.title);
        setSession(page.session);
        setContentAccess(Boolean(page.contentAccess));
        setLoading(false);
        setError('');
        if (page.reset) {
          cursor = '';
          setEvents([]);
          schedule(100);
          return;
        }
        const firstPage = !cursor;
        cursor = page.cursor;
        if (firstPage || page.events.length)
          setEvents((previous) => (firstPage ? page.events : [...previous, ...page.events]));
        schedule(page.events.length === 100 ? 0 : 3000);
      } catch (cause) {
        if (controller.signal.aborted) return;
        // Do not retain evidence after an authorization or resource-scope failure.
        if (cause instanceof ApiError && [400, 401, 403, 404].includes(cause.status)) {
          setEvents([]);
          setTitle('');
          setLastRead(undefined);
          setSession(undefined);
          setContentAccess(false);
        }
        setLoading(false);
        setError(cause instanceof Error ? cause.message : '会话记录加载失败');
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timerRef.current);
    };
  }, [id, tid, retry]);
  const selectedRun = params.get('run');
  const runQuery = useQuery<SessionMonitorRun | null>({
    queryKey: ['session-monitor-run', tid, id, selectedRun],
    enabled: Boolean(selectedRun && session && !error),
    retry: false,
    gcTime: 0,
    refetchInterval: (query) => (query.state.error ? false : 5000),
    queryFn: async ({ signal }) => {
      const result = await apiGet<{ items: SessionMonitorRun[] }>(base + '/run-history', {
        query: { tenantId: tid, runId: selectedRun },
        signal
      });
      return result.items.find((item) => item.id === selectedRun && item.sessionId === id) ?? null;
    }
  });
  const run = !error && !runQuery.error && session ? runQuery.data : undefined;
  const runIds = Array.from(new Set(events.flatMap((e) => (e.runId ? [e.runId] : []))));
  const visible = events.filter((e) => !important || presentMonitorEvent(e).attention);
  const runStatus = new Map<string, string>();
  for (const event of events)
    if (event.runId && event.status) runStatus.set(event.runId, event.status);
  if (run?.id && run.status) runStatus.set(run.id, run.status);
  const modelRequests = events.reduce(
    (sum, event) =>
      event.kind === 'model' ? sum + Math.max(event.requestFacts?.length ?? 0, 1) : sum,
    0
  );
  const returnToRuns = typeof state?.monitorRunList === 'string';
  const returnHref = returnToRuns
    ? '/tenant/agent/observability?' + state.monitorRunList
    : monitorPath(params);
  const canceling =
    session?.status === 'canceling' ||
    run?.status === 'canceling' ||
    [...runStatus.values()].includes('canceling');
  return (
    <section className="session-monitor">
      <header className="session-trace-header">
        <Link to={rebaseAdminHref(returnHref, pathname)}>
          {returnToRuns ? '返回运行列表' : '返回会话列表'}
        </Link>
        <h2>{title || '未命名会话'}</h2>
        <Button
          type="text"
          aria-pressed={paused}
          onClick={() => {
            setPaused((value) => {
              if (value) setRetry((n) => n + 1);
              else clearTimeout(timerRef.current);
              return !value;
            });
          }}
        >
          {paused ? '恢复自动刷新' : '暂停自动刷新'}
        </Button>
        <Button type="text" onClick={() => setRetry((n) => n + 1)}>
          刷新
        </Button>
      </header>
      {session && (
        <>
          <p className="session-trace-meta">
            <span>{ownerLabel(session)}</span>
            <span>会话{states[session.lifecycle] ?? session.lifecycle}</span>
            <span>
              {runIds.length} 轮运行 · {modelRequests} 个模型请求
            </span>
            <span>最近运行：{states[session.status] ?? session.status}</span>
            <span>{contentAccess ? '正文已授权' : '正文未授权'}</span>
          </p>
          <p className="session-trace-identity">
            会话 ID：{id} · 创建于 {formatFullDateTime(session.createdAt)} ·{' '}
            {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </p>
          {run?.failureCode && (
            <StatusNotice as="p" tone="error" className="session-trace-identity">
              失败 · {run.failureCode}
            </StatusNotice>
          )}
        </>
      )}
      <InlineTabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'events', label: '全部过程' },
          { key: 'authorizations', label: '工具授权' }
        ]}
      />
      {tab === 'authorizations' && session && <SessionAuthorizations tid={tid} id={id} />}
      {tab === 'events' && (
        <div className="session-trace-toolbar">
          <Button type="text" aria-pressed={important} onClick={() => setImportant(!important)}>
            {important ? '显示全部过程' : '只看等待与授权'}
          </Button>
          <StatusNotice as="span" tone="error">
            {error ? '刷新已中断' : paused ? '自动刷新已暂停' : '每 3 秒刷新'}
            {lastRead ? ` · 更新于 ${formatFullDateTime(lastRead)}` : ''}
          </StatusNotice>
        </div>
      )}
      {runQuery.error && selectedRun && tab === 'events' && (
        <Alert
          type="error"
          title="运行记录读取失败"
          action={<Button onClick={() => void runQuery.refetch()}>重试</Button>}
        />
      )}
      {tab !== 'events' ? null : loading && !visible.length && !error ? (
        <ContentState busy title={interfaceCopy('读取中')} />
      ) : !visible.length && !error ? (
        <Empty description={important ? '没有等待或授权记录' : '暂无执行记录'} />
      ) : (
        <SessionTraceReading
          events={visible}
          contentAccess={contentAccess}
          runOrder={runIds}
          runStatus={runStatus}
          canceling={canceling}
          refreshError={error || undefined}
          lastRead={lastRead}
          onRetry={() => setRetry((n) => n + 1)}
          onAuthorization={(runId, callId) => setTab('authorizations', runId, callId)}
        />
      )}
    </section>
  );
}

interface EnterpriseSession {
  requestCount?: number;
  id: string;
  title: string;
  ownerId: string;
  ownerType: string;
  ownerName: string | null;
  ownerEmail: string | null;
  lifecycle: string;
  status: string;
  runId: string | null;
  createdAt: string;
  updatedAt: string;
}
function ownerLabel(s: EnterpriseSession) {
  return (
    s.ownerName ||
    s.ownerEmail ||
    `${s.ownerType === 'human' ? '成员' : s.ownerType === 'agent' ? '智能体' : '服务'} · ${s.ownerId}`
  );
}
function monitorPath(params: URLSearchParams, session?: string) {
  const q = new URLSearchParams(params);
  q.delete('session');
  q.delete('cursor');
  q.delete('run');
  q.delete('view');
  q.delete('authorizationPage');
  q.delete('approvalRun');
  q.delete('approvalCall');
  if (session) q.set('session', session);
  return '/tenant/session-monitor?' + q.toString();
}
interface Authorization {
  runId: string;
  callId: string;
  tool: string;
  status: string;
  reason: string | null;
  requestedAt: string;
  expiresAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  sideEffect: string | null;
  mode: string | null;
  source: string;
}
const reasons: Record<string, string> = {
  'delegation-required': '需要权限委派',
  'operation-confirmation': '操作确认',
  'mandatory-confirmation': '必须确认'
};
const modes: Record<string, string> = {
  always_ask: '每次询问',
  on_demand: '按需询问',
  full_access: '完全访问'
};
function SessionAuthorizations({ tid, id }: { tid: string; id: string }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const runId = params.get('approvalRun') || undefined;
  const callId = params.get('approvalCall') || undefined;
  const page = Math.max(1, Number(params.get('authorizationPage')) || 1);
  const compact = Grid.useBreakpoint().lg === false;
  const setPage = (page: number) => {
    const q = new URLSearchParams(params);
    q.set('authorizationPage', String(page));
    setParams(q, { state });
  };
  const data = useQuery({
    queryKey: ['management-session-authorizations', tid, id, page, runId, callId],
    queryFn: ({ signal }) =>
      apiGet<{ authorizations: Authorization[]; total: number }>(
        base + '/' + encodeURIComponent(id) + '/authorizations',
        { query: { tenantId: tid, page, runId, callId }, signal }
      ),
    retry: false,
    gcTime: 0,
    refetchInterval: 3000
  });
  if (data.error)
    return (
      <Alert
        type="error"
        title="工具授权读取失败"
        description={data.error.message}
        action={<Button onClick={() => void data.refetch()}>重试</Button>}
      />
    );
  return (
    <>
      {runId && callId && (
        <Button
          type="link"
          onClick={() => {
            const q = new URLSearchParams(params);
            q.delete('approvalRun');
            q.delete('approvalCall');
            q.delete('authorizationPage');
            setParams(q, { state });
          }}
        >
          查看全部授权记录
        </Button>
      )}
      <Table<Authorization>
        rowKey={(a) => a.source + ':' + a.runId + ':' + a.callId}
        size="small"
        loading={data.isLoading}
        dataSource={data.data?.authorizations ?? []}
        scroll={compact ? undefined : { x: 'max-content' }}
        showHeader={!compact}
        pagination={{
          current: page,
          pageSize: 20,
          total: data.data?.total ?? 0,
          showSizeChanger: false,
          onChange: setPage
        }}
        locale={{ emptyText: '暂无工具授权记录' }}
        columns={
          compact
            ? [
                {
                  title: '工具授权',
                  render: (_, a) => (
                    <div className="session-monitor-record">
                      <strong>
                        {a.tool} · {states[a.status] ?? a.status}
                      </strong>
                      <span>{a.reason ? (reasons[a.reason] ?? a.reason) : '原因未记录'}</span>
                      <span>
                        决定人 ·{' '}
                        {a.decidedByName ||
                          (a.decidedBy?.startsWith('policy:mode-change:')
                            ? '授权策略变更'
                            : a.decidedBy) ||
                          '未记录'}
                      </span>
                      <span>
                        申请 {formatFullDateTime(a.requestedAt)} · 决定{' '}
                        {formatFullDateTime(a.decidedAt)}
                      </span>
                    </div>
                  )
                }
              ]
            : [
                { title: '工具', dataIndex: 'tool' },
                {
                  title: '状态',
                  dataIndex: 'status',
                  render: (v: string) => (
                    <Tag
                      color={
                        v === 'pending'
                          ? 'warning'
                          : v === 'approved'
                            ? 'success'
                            : v === 'rejected'
                              ? 'error'
                              : undefined
                      }
                    >
                      {v === 'pending' ? '等待授权' : (states[v] ?? v)}
                    </Tag>
                  )
                },
                {
                  title: '授权原因',
                  dataIndex: 'reason',
                  render: (v: string | null) => (v ? (reasons[v] ?? v) : '未记录')
                },
                {
                  title: '决定人',
                  render: (_, a) =>
                    a.decidedByName ||
                    (a.decidedBy?.startsWith('policy:mode-change:')
                      ? '授权策略变更'
                      : a.decidedBy) ||
                    '—'
                },
                { title: '申请时间', dataIndex: 'requestedAt', render: formatFullDateTime },
                {
                  title: '决定时间',
                  dataIndex: 'decidedAt',
                  render: (v: string | null) => (v ? formatFullDateTime(v) : '—')
                }
              ]
        }
        expandable={{
          ...(runId && callId
            ? {
                expandedRowKeys: data.data?.authorizations.map(
                  (a) => a.source + ':' + a.runId + ':' + a.callId
                ),
                showExpandColumn: false
              }
            : {}),
          expandedRowRender: (a) => (
            <div className="session-monitor-authorization-detail">
              <Descriptions
                size="small"
                column={{ xs: 1, sm: 2 }}
                items={[
                  { key: 'run', label: '运行 ID', children: a.runId },
                  { key: 'call', label: '调用 ID', children: a.callId },
                  {
                    key: 'mode',
                    label: '授权策略',
                    children: a.mode ? (modes[a.mode] ?? a.mode) : '未记录'
                  },
                  {
                    key: 'effects',
                    label: '操作影响',
                    children:
                      (
                        {
                          none: '只读',
                          idempotent: '幂等写入',
                          'external-unknown': '外部操作'
                        } as Record<string, string>
                      )[a.sideEffect ?? ''] ?? '未记录'
                  },
                  {
                    key: 'expires',
                    label: '有效期至',
                    children: a.expiresAt ? formatFullDateTime(a.expiresAt) : '未记录'
                  }
                ]}
              />
            </div>
          )
        }}
      />
    </>
  );
}
interface SearchForm {
  q?: string;
  owner?: string;
  status?: string;
  lifecycle?: string;
  range?: [Dayjs, Dayjs];
}
export default function SessionMonitorPage() {
  const { tid } = useAdminRouteQuery();
  const compact = Grid.useBreakpoint().md === false;
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm<SearchForm>();
  const id = params.get('session') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = Object.fromEntries(
    ['q', 'owner', 'status', 'lifecycle', 'from', 'to'].flatMap((k) =>
      params.get(k) ? [[k, params.get(k)!]] : []
    )
  );
  const [refreshing, setRefreshing] = useState(true);
  // 只让被点击的按钮进入加载态：后台自动刷新不再联动任意按钮转圈。
  const [pendingAction, setPendingAction] = useState<'query' | 'refresh' | undefined>();
  const list = useQuery({
    queryKey: ['management-session-monitor', tid, query, page],
    queryFn: ({ signal }) =>
      apiGet<{ sessions: EnterpriseSession[]; total: number }>(base, {
        query: { tenantId: tid, ...query, page },
        signal
      }),
    enabled: !id,
    retry: false,
    gcTime: 0,
    refetchInterval: (query) => (refreshing && !query.state.error ? 15000 : false)
  });
  useLayoutEffect(() => {
    if (id) return;
    form.setFieldsValue({
      q: params.get('q') || '',
      owner: params.get('owner') || '',
      status: params.get('status') || '',
      lifecycle: params.get('lifecycle') || '',
      range:
        params.get('from') && params.get('to')
          ? [dayjs(params.get('from')), dayjs(params.get('to'))]
          : undefined
    });
  }, [params, form, id]);
  useEffect(() => {
    if (!list.isFetching) setPendingAction(undefined);
  }, [list.isFetching]);
  const search = (values: SearchForm) => {
    const q = new URLSearchParams({ tid });
    for (const key of ['q', 'owner', 'status', 'lifecycle'] as const)
      if (values[key]?.trim()) q.set(key, values[key]!.trim());
    if (values.range?.[0] && values.range[1]) {
      q.set('from', values.range[0].toISOString());
      q.set('to', values.range[1].toISOString());
    }
    // 参数未变化时不会触发请求，不进入加载态。
    setPendingAction(q.toString() === params.toString() ? undefined : 'query');
    setParams(q);
  };
  const refresh = () => {
    setPendingAction('refresh');
    void list.refetch();
  };
  return (
    <ProPageContainer surface="admin">
      {id ? (
        <SessionEvents key={tid + id} tid={tid} id={id} />
      ) : (
        <section className="session-monitor">
          <PageHeader
            title="会话监控"
            actions={
              <>
                <span className="session-monitor-stamp">
                  {refreshing ? '15 秒刷新' : '自动刷新已暂停'} · 更新于{' '}
                  {list.dataUpdatedAt
                    ? new Date(list.dataUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })
                    : '--:--:--'}
                </span>
                <Button
                  type="link"
                  aria-pressed={!refreshing}
                  onClick={() => setRefreshing((v) => !v)}
                >
                  {refreshing ? '暂停刷新' : '恢复刷新'}
                </Button>
                <Button
                  variant="outlined"
                  loading={pendingAction === 'refresh' && list.isFetching}
                  onClick={refresh}
                >
                  刷新
                </Button>
              </>
            }
          />
          <Form form={form} layout="vertical" onFinish={search} className="session-monitor-query">
            <div className="session-monitor-query-row">
              <Form.Item
                className="session-monitor-query-field session-monitor-query-field-wide"
                name="q"
                label="会话 / 请求"
              >
                <Input allowClear placeholder="标题、会话 ID 或请求 ID" />
              </Form.Item>
              <Form.Item className="session-monitor-query-field" name="owner" label="会话所属人">
                <Input allowClear placeholder="姓名、邮箱或成员 ID" />
              </Form.Item>
              <Form.Item className="session-monitor-query-field" name="status" label="最近运行">
                <Select
                  options={[
                    '',
                    'idle',
                    'pending',
                    'running',
                    'succeeded',
                    'failed',
                    'canceled',
                    'canceling'
                  ].map((value) => ({ value, label: value ? states[value] : '全部' }))}
                />
              </Form.Item>
            </div>
            <div className="session-monitor-query-row">
              <Form.Item
                className="session-monitor-query-field session-monitor-query-field-narrow"
                name="lifecycle"
                label="会话状态"
              >
                <Select
                  options={['', 'open', 'archived'].map((value) => ({
                    value,
                    label: value ? states[value] : '全部'
                  }))}
                />
              </Form.Item>
              <Form.Item
                className="session-monitor-query-field session-monitor-query-field-wide"
                name="range"
                label={`更新时间 · ${Intl.DateTimeFormat().resolvedOptions().timeZone}`}
              >
                <DatePicker.RangePicker showTime />
              </Form.Item>
              <Form.Item className="session-monitor-query-actions">
                <Space>
                  <Button
                    type="link"
                    onClick={() => {
                      form.resetFields();
                      search({});
                    }}
                  >
                    重置
                  </Button>
                  <Button
                    type="primary"
                    htmlType="submit"
                    loading={pendingAction === 'query' && list.isFetching}
                  >
                    查询
                  </Button>
                </Space>
              </Form.Item>
            </div>
          </Form>
          {list.error && (
            <Alert
              type="error"
              showIcon
              title="刷新暂时失败"
              description={
                list.data
                  ? `${list.error.message}。以下仍为上次成功读取的会话。刷新只重新读取列表。`
                  : list.error.message
              }
              action={<Button onClick={() => void list.refetch()}>重试</Button>}
            />
          )}
          {(list.data || !list.error) && (
            <Table<EnterpriseSession>
              rowKey="id"
              size="small"
              loading={list.isLoading}
              dataSource={list.data?.sessions ?? []}
              scroll={compact ? undefined : { x: 'max-content' }}
              showHeader={!compact}
              pagination={{
                current: page,
                pageSize: 20,
                total: list.data?.total ?? 0,
                showSizeChanger: false,
                showTotal: (total) => `共 ${total} 个会话 · 每页 20 条`,
                onChange: (p) => {
                  const q = new URLSearchParams(params);
                  q.set('page', String(p));
                  setParams(q);
                }
              }}
              rowClassName={() => 'session-monitor-row'}
              onRow={(s) => ({
                onClick: (event) => {
                  const target = event.target as HTMLElement | null;
                  if (target?.closest('a,button')) return;
                  navigate(rebaseAdminHref(monitorPath(params, s.id), pathname));
                }
              })}
              locale={{
                emptyText: Object.keys(query).length ? '没有匹配的会话' : '当前企业暂无会话'
              }}
              columns={
                compact
                  ? [
                      {
                        title: '会话',
                        render: (_, s) => (
                          <div className="session-monitor-record">
                            <Link to={rebaseAdminHref(monitorPath(params, s.id), pathname)}>
                              {s.title || '未命名会话'}
                            </Link>
                            <span>
                              {ownerLabel(s)} · {states[s.status] ?? s.status} ·{' '}
                              {states[s.lifecycle] ?? s.lifecycle}
                            </span>
                            <span>
                              模型请求 {s.requestCount ?? '未返回'} · 更新{' '}
                              {formatFullDateTime(s.updatedAt)}
                            </span>
                          </div>
                        )
                      }
                    ]
                  : [
                      {
                        title: '会话',
                        dataIndex: 'title',
                        render: (_, s) => (
                          <Link
                            className="session-monitor-title"
                            to={rebaseAdminHref(monitorPath(params, s.id), pathname)}
                          >
                            {s.title || '未命名会话'}
                          </Link>
                        )
                      },
                      {
                        title: '所属人',
                        render: (_, s) => <span title={s.ownerId}>{ownerLabel(s)}</span>
                      },
                      {
                        title: '最近运行',
                        dataIndex: 'status',
                        render: (v: string) => (
                          <Tag
                            color={
                              v === 'failed' ? 'error' : v === 'running' ? 'processing' : undefined
                            }
                          >
                            {states[v] ?? v}
                          </Tag>
                        )
                      },
                      {
                        title: '模型请求',
                        dataIndex: 'requestCount',
                        render: (count: number | undefined) => count ?? '未返回'
                      },
                      {
                        title: '会话状态',
                        dataIndex: 'lifecycle',
                        render: (v: string) => states[v] ?? v
                      },
                      { title: '更新时间', dataIndex: 'updatedAt', render: formatFullDateTime }
                    ]
              }
            />
          )}
        </section>
      )}
    </ProPageContainer>
  );
}
