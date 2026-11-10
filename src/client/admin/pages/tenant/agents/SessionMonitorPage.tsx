import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Space,
  Spin,
  Tag,
  Form,
  Input,
  Select,
  DatePicker,
  Table,
  Descriptions,
  Tabs
} from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { apiGet } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useAdminRouteQuery } from '../../../routing';
import { traceDetailPath } from '../gatewayRequestNavigation';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import './SessionMonitorPage.css';

export interface MonitorEvent {
  seq: string;
  type: string;
  at?: string;
  runId?: string;
  kind?: string;
  status?: string;
  disposition?: string;
  note?: string;
  name?: string;
  approval?: string;
  callId?: string;
  actorId?: string;
  requests: string[];
}
const names: Record<string, string> = {
  'run.started': '开始执行',
  'run.settled': '执行结束',
  'run.authorization_revoked': '运行授权已撤销',
  'input.accepted': '收到输入',
  'input.delivered': '输入已送达',
  'input.delivery_deferred': '输入延迟送达',
  'input.queued': '输入已排队',
  'input.rejected': '输入被拒绝',
  'question.asked': '等待回答',
  'question.answered': '已收到回答',
  'question.follow_up_refused': '后续输入被拒绝',
  'agent.message.committed': '回复已生成',
  'agent.message.interrupted': '回复中断',
  'artifact.available': '产物已生成',
  'artifact.validation': '产物校验',
  'plan.updated': '计划更新',
  'goal.created': '目标已创建',
  'goal.updated': '目标更新',
  'goal.woken': '目标唤醒',
  'goal.stopped': '目标停止',
  'delegation.updated': '委派进度',
  'context.compacted': '上下文已整理',
  'skill.applied': '载入技能',
  'plugin.applied': '载入插件',
  'knowledge.retrieved': '知识检索',
  'surface.published': '交互已呈现',
  'surface.action': '收到交互操作',
  'delivery.approved': '交付已获授权',
  'delivery.drafted': '准备交付',
  'delivery.receipt': '收到交付回执',
  'session.created': '会话已创建',
  'graph.sealed': '执行计划已确定',
  'history.user_message': '用户消息',
  'history.agent_message': '智能体回复'
};
const states: Record<string, string> = {
  pending: '等待',
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  success: '成功',
  succeeded: '成功',
  failed: '失败',
  rejected: '已拒绝',
  interrupted: '已中断',
  cancelled: '已取消',
  canceling: '取消中',
  canceled: '已取消',
  approved: '已授权',
  denied: '已拒绝',
  recorded: '已记录',
  unknown: '结果未知',
  expired: '已过期',
  idle: '未运行',
  open: '正常',
  archived: '已归档',
  accepted: '已接收',
  steer_pending: '等待送达',
  processed: '已处理',
  applied: '已应用',
  runtime_received: '运行已接收'
};
export function presentMonitorEvent(e: MonitorEvent) {
  const input = e.type.startsWith('input.');
  const approval =
    e.type === 'run.authorization_revoked' || e.type === 'delivery.approved' || Boolean(e.approval);
  const additional =
    input && (e.kind === 'steer' || e.kind === 'queue' || e.type === 'input.queued');
  let title = names[e.type] ?? e.type;
  if (e.type === 'call.updated') title = e.kind === 'model' ? '模型请求' : '工具调用';
  if (additional && e.type === 'input.accepted')
    title = e.kind === 'steer' ? '收到追加输入' : '收到排队输入';
  const badge = e.approval
    ? ({ pending: '等待授权', approved: '已授权', rejected: '授权已拒绝', cancelled: '授权已取消' }[
        e.approval
      ] ?? e.approval)
    : approval
      ? '授权'
      : additional
        ? '追加输入'
        : e.type === 'question.asked'
          ? '需要回答'
          : undefined;
  return {
    title,
    badge,
    state: states[e.status ?? e.disposition ?? ''] ?? e.status ?? e.disposition,
    attention: approval || additional || e.type === 'question.asked'
  };
}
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
  const [title, setTitle] = useState('');
  const [session, setSession] = useState<EnterpriseSession>();
  const [contentAccess, setContentAccess] = useState(false);
  const tab = params.get('view') === 'authorizations' ? 'authorizations' : 'events';
  const setTab = (view: string) => {
    const q = new URLSearchParams(params);
    q.set('view', view);
    q.delete('authorizationPage');
    setParams(q);
  };
  const [important, setImportant] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let cursor = '';
    setEvents([]);
    setTitle('');
    setSession(undefined);
    setError('');
    setLoading(true);
    async function read() {
      try {
        const page = await apiGet<EventPage>(base + '/' + encodeURIComponent(id) + '/events', {
          query: { tenantId: tid, ...(cursor ? { cursor } : {}) },
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        setTitle(page.title);
        setSession(page.session);
        setContentAccess(Boolean(page.contentAccess));
        setLoading(false);
        if (page.reset) {
          cursor = '';
          setEvents([]);
          timer = setTimeout(read, 100);
          return;
        }
        cursor = page.cursor;
        if (page.events.length) setEvents((previous) => [...previous, ...page.events]);
        timer = setTimeout(read, page.events.length === 100 ? 0 : 3000);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setEvents([]);
        setTitle('');
        setSession(undefined);
        setLoading(false);
        setError(cause instanceof Error ? cause.message : '会话记录加载失败');
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, tid, retry]);
  const visible = important ? events.filter((e) => presentMonitorEvent(e).attention) : events;
  return (
    <section className="session-monitor">
      <header>
        <Link to={monitorPath(params)}>返回会话列表</Link>
        <h2>{title || '会话执行过程'}</h2>
      </header>
      {session && (
        <Descriptions
          size="small"
          column={{ xs: 1, sm: 2, lg: 3 }}
          items={[
            { key: 'owner', label: '会话所属人', children: ownerLabel(session) },
            { key: 'state', label: '最近运行', children: states[session.status] ?? session.status },
            {
              key: 'lifecycle',
              label: '会话状态',
              children: states[session.lifecycle] ?? session.lifecycle
            },
            { key: 'created', label: '创建时间', children: formatFullDateTime(session.createdAt) },
            { key: 'updated', label: '更新时间', children: formatFullDateTime(session.updatedAt) },
            {
              key: 'content',
              label: '正文权限',
              children: contentAccess ? '按会话授权可读' : '未授予会话正文权限'
            },
            { key: 'id', label: '会话 ID', children: id }
          ]}
        />
      )}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'events', label: '执行过程' },
          { key: 'authorizations', label: '工具授权' }
        ]}
      />
      {tab === 'authorizations' && !error && <SessionAuthorizations tid={tid} id={id} />}
      {tab === 'events' && (
        <Space wrap>
          <Tag>自动刷新</Tag>
          <Button
            type={important ? 'primary' : 'default'}
            aria-pressed={important}
            onClick={() => setImportant(!important)}
          >
            只看授权、提问与追加
          </Button>
        </Space>
      )}
      {error ? (
        <Alert
          type="error"
          showIcon
          title={error}
          action={<Button onClick={() => setRetry((n) => n + 1)}>重新读取</Button>}
        />
      ) : tab !== 'events' ? null : loading ? (
        <Spin />
      ) : !visible.length ? (
        <Empty description={important ? '没有授权、提问或追加记录' : '暂无执行记录'} />
      ) : (
        <ol className="session-monitor-timeline" aria-label="会话执行时间线">
          {visible.map((e, index) => {
            const p = presentMonitorEvent(e);
            const run = e.runId !== visible[index - 1]?.runId ? e.runId : undefined;
            return (
              <li key={e.seq} data-attention={p.attention || undefined}>
                <div>
                  <time>{e.at ? formatFullDateTime(e.at) : '—'}</time>
                  <strong>{p.title}</strong>
                  {p.badge && (
                    <Tag
                      color={
                        e.approval === 'rejected'
                          ? 'error'
                          : e.approval === 'approved'
                            ? 'success'
                            : 'warning'
                      }
                    >
                      {p.badge}
                    </Tag>
                  )}
                  {p.state && <span>{p.state}</span>}
                </div>
                {e.note && <p className="session-monitor-note">{e.note}</p>}
                {(e.name || run || e.requests.length > 0) && (
                  <div className="session-monitor-meta">
                    {e.name && <span>{e.name}</span>}
                    {e.kind === 'tool' && e.approval && e.callId && (
                      <Button type="link" onClick={() => setTab('authorizations')}>
                        查看工具授权
                      </Button>
                    )}
                    {run && <span>运行 {run}</span>}
                    {e.requests.map((request) => (
                      <Link
                        key={request}
                        state={{ sessionMonitor: id }}
                        to={traceDetailPath(tid, request)}
                      >
                        请求 {request}
                      </Link>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

interface EnterpriseSession {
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
  q.delete('view');
  q.delete('authorizationPage');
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
  const page = Math.max(1, Number(params.get('authorizationPage')) || 1);
  const setPage = (page: number) => {
    const q = new URLSearchParams(params);
    q.set('authorizationPage', String(page));
    setParams(q);
  };
  const data = useQuery({
    queryKey: ['management-session-authorizations', tid, id, page],
    queryFn: ({ signal }) =>
      apiGet<{ authorizations: Authorization[]; total: number }>(
        base + '/' + encodeURIComponent(id) + '/authorizations',
        { query: { tenantId: tid, page }, signal }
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
    <Table<Authorization>
      rowKey={(a) => a.source + ':' + a.runId + ':' + a.callId}
      size="small"
      loading={data.isLoading}
      dataSource={data.data?.authorizations ?? []}
      scroll={{ x: 'max-content' }}
      pagination={{
        current: page,
        pageSize: 20,
        total: data.data?.total ?? 0,
        showSizeChanger: false,
        onChange: setPage
      }}
      locale={{ emptyText: '暂无工具授权记录' }}
      columns={[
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
            (a.decidedBy?.startsWith('policy:mode-change:') ? '授权策略变更' : a.decidedBy) ||
            '—'
        },
        { title: '申请时间', dataIndex: 'requestedAt', render: formatFullDateTime },
        {
          title: '决定时间',
          dataIndex: 'decidedAt',
          render: (v: string | null) => (v ? formatFullDateTime(v) : '—')
        }
      ]}
      expandable={{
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
  const [params, setParams] = useSearchParams();
  const [form] = Form.useForm<SearchForm>();
  const id = params.get('session') || '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = Object.fromEntries(
    ['q', 'owner', 'status', 'lifecycle', 'from', 'to'].flatMap((k) =>
      params.get(k) ? [[k, params.get(k)!]] : []
    )
  );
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
    refetchInterval: 15000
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
  const search = (values: SearchForm) => {
    const q = new URLSearchParams({ tid });
    for (const key of ['q', 'owner', 'status', 'lifecycle'] as const)
      if (values[key]?.trim()) q.set(key, values[key]!.trim());
    if (values.range?.[0] && values.range[1]) {
      q.set('from', values.range[0].toISOString());
      q.set('to', values.range[1].toISOString());
    }
    setParams(q);
  };
  return (
    <ProPageContainer surface="admin">
      {id ? (
        <SessionEvents key={tid + id} tid={tid} id={id} />
      ) : (
        <section className="session-monitor">
          <Form form={form} layout="vertical" onFinish={search} className="session-monitor-query">
            <Form.Item className="session-monitor-query-field" name="q" label="会话">
              <Input allowClear placeholder="标题或会话 ID" />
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
            <Form.Item className="session-monitor-query-field" name="lifecycle" label="会话状态">
              <Select
                options={['', 'open', 'archived'].map((value) => ({
                  value,
                  label: value ? states[value] : '全部'
                }))}
              />
            </Form.Item>
            <Form.Item className="session-monitor-query-field" name="range" label="更新时间">
              <DatePicker.RangePicker showTime />
            </Form.Item>
            <Space className="session-monitor-query-actions">
              <Button type="primary" htmlType="submit" loading={list.isFetching}>
                查询
              </Button>
              <Button
                onClick={() => {
                  form.resetFields();
                  search({});
                }}
              >
                重置
              </Button>
              <Button type="text" onClick={() => void list.refetch()} loading={list.isFetching}>
                刷新
              </Button>
            </Space>
          </Form>
          {list.error ? (
            <Alert
              type="error"
              showIcon
              title="会话列表加载失败"
              description={list.error.message}
            />
          ) : (
            <Table<EnterpriseSession>
              rowKey="id"
              size="small"
              loading={list.isLoading}
              dataSource={list.data?.sessions ?? []}
              scroll={{ x: 'max-content' }}
              pagination={{
                current: page,
                pageSize: 20,
                total: list.data?.total ?? 0,
                showSizeChanger: false,
                showTotal: (total) => `共 ${total} 个会话`,
                onChange: (p) => {
                  const q = new URLSearchParams(params);
                  q.set('page', String(p));
                  setParams(q);
                }
              }}
              locale={{
                emptyText: Object.keys(query).length ? '没有匹配的会话' : '当前企业暂无会话'
              }}
              columns={[
                {
                  title: '会话',
                  dataIndex: 'title',
                  render: (_, s) => (
                    <Link className="session-monitor-title" to={monitorPath(params, s.id)}>
                      {s.title || '未命名会话'}
                    </Link>
                  )
                },
                {
                  title: '会话所属人',
                  render: (_, s) => <span title={s.ownerId}>{ownerLabel(s)}</span>
                },
                {
                  title: '最近运行',
                  dataIndex: 'status',
                  render: (v: string) => (
                    <Tag
                      color={v === 'failed' ? 'error' : v === 'running' ? 'processing' : undefined}
                    >
                      {states[v] ?? v}
                    </Tag>
                  )
                },
                {
                  title: '会话状态',
                  dataIndex: 'lifecycle',
                  render: (v: string) => states[v] ?? v
                },
                { title: '更新时间', dataIndex: 'updatedAt', render: formatFullDateTime }
              ]}
            />
          )}
        </section>
      )}
    </ProPageContainer>
  );
}
