import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useContext } from 'react';
import { AuthContext } from '../../../shared/auth/AuthContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Disclosure, Button, ContentState, Table } from '@keeco/components/basic';
import { ManagementList } from '@keeco/components/advanced/ManagementList';
import { formatFullDateTime } from '@keeco/shared/domain';
import { useCompactViewport } from '../../../shared/hooks/useCompactViewport';
import { ApiError } from '../../../shared/api/errors';
import {
  computerUseApi,
  interactionOpsApi,
  type ComputerUseStatus,
  type InteractionOpsStatus
} from '../../../shared/api/interactions';
import { useAdminRouteQuery } from '../../routing';
import DeviceConsolePage from './DeviceConsolePage';
import { AvailabilityFacts } from './InteractionAvailability';
import './InteractionOpsPage.css';

const labels: Record<string, string> = {
  provisioning: '准备中',
  ready: '就绪',
  active: '使用中',
  draining: '释放中',
  quarantined: '隔离',
  unavailable: '不可用',
  closed: '已关闭',
  accepted: '已接收',
  dispatched: '已派发',
  executing: '执行中',
  awaiting_verification: '待验证',
  settled: '已结算',
  unknown: '未知',
  archived: '已归档',
  browser: '浏览器',
  computer: '桌面',
  info: '信息',
  warn: '警告',
  error: '错误'
};

function shortId(id: string) {
  return id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-4) : id;
}

function Identifier({ value }: { value: string }) {
  return (
    <span title={value} aria-label={value}>
      {shortId(value)}
    </span>
  );
}

type Resource = InteractionOpsStatus['resources']['live'][number];
const columns = [
  {
    title: '资源 / 类型',
    key: 'resource',
    render: (_: unknown, row: Resource) => (
      <div className="device-ops-cell">
        <Identifier value={row.resourceId} />
        <span>{labels[row.kind] ?? row.kind}</span>
      </div>
    )
  },
  {
    title: '归属账号 / 工作区',
    key: 'owner',
    render: (_: unknown, row: Resource) => (
      <div className="device-ops-cell">
        <Identifier value={row.ownerAccountId} />
        <Identifier value={row.workspaceId} />
      </div>
    )
  },
  {
    title: '状态',
    key: 'status',
    render: (_: unknown, row: Resource) => labels[row.status] ?? row.status
  },
  {
    title: '更新时间',
    key: 'updated',
    render: (_: unknown, row: Resource) => (
      <time dateTime={row.updatedAt} title={formatFullDateTime(row.updatedAt)}>
        {formatFullDateTime(row.updatedAt).slice(5)}
      </time>
    )
  },
  { title: '原因', key: 'reason', render: (_: unknown, row: Resource) => row.statusReason || '—' }
];

function ResourceList({ resources }: { resources: Resource[] }) {
  const compact = useCompactViewport();
  if (compact && resources.length)
    return (
      <ul className="device-ops-records">
        {resources.map((row) => (
          <li key={row.resourceId}>
            <dl>
              {columns.map((column) => (
                <div key={column.key}>
                  <dt>{column.title}</dt>
                  <dd>{column.render(undefined, row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    );
  return (
    <ManagementList>
      <Table<Resource>
        className="keeco-management-list-table"
        rowKey="resourceId"
        tableLayout="fixed"
        dataSource={resources}
        columns={columns}
        pagination={false}
        locale={{ emptyText: '当前企业没有存活资源' }}
      />
    </ManagementList>
  );
}

export default function TenantInteractionOpsPage() {
  const { tid } = useAdminRouteQuery();
  const user = useContext(AuthContext)?.user;
  const client = useQueryClient();
  const queryKey = ['interaction-ops', tid, user?.id];
  const gatesKey = ['interaction-ops-gates', tid, user?.id];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<InteractionOpsStatus | null> => {
      try {
        return await interactionOpsApi.status(signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status))
          client.setQueryData(queryKey, null);
        throw error;
      }
    },
    retry: false
  });
  const gatesQuery = useQuery({
    queryKey: gatesKey,
    queryFn: async ({ signal }): Promise<ComputerUseStatus | null> => {
      try {
        return await computerUseApi.status(signal);
      } catch (error) {
        if (error instanceof ApiError && [401, 403].includes(error.status))
          client.setQueryData(gatesKey, null);
        throw error;
      }
    },
    retry: false
  });
  const denied = query.error instanceof ApiError && [401, 403].includes(query.error.status);
  const gatesDenied =
    gatesQuery.error instanceof ApiError && [401, 403].includes(gatesQuery.error.status);
  const status = denied ? undefined : query.data;
  const gates = gatesDenied ? null : (gatesQuery.data ?? null);
  const refresh = () => {
    void query.refetch();
    void gatesQuery.refetch();
  };
  return (
    <DeviceConsolePage
      title="浏览器与桌面"
      active="ops"
      onRefresh={refresh}
      loading={query.isFetching || gatesQuery.isFetching}
    >
      {query.error && (
        <ContentState
          title={
            denied
              ? '无权查看交互运行状态'
              : status
                ? '刷新失败，已保留上次结果'
                : '无法加载浏览器与桌面'
          }
          tone="error"
          description={denied ? '请确认当前账号的管理授权。' : '当前无法读取运行状态，请稍后重试。'}
          actions={
            <Button type="primary" onClick={refresh}>
              重试
            </Button>
          }
        />
      )}
      {!status && query.isPending && <ContentState busy title="正在加载浏览器与桌面" />}
      {status && (
        <OpsSnapshot
          status={status}
          gates={gatesQuery.isPending ? undefined : gates}
          readAt={query.dataUpdatedAt}
        />
      )}
    </DeviceConsolePage>
  );
}

function OpsSnapshot({
  status,
  gates,
  readAt
}: {
  status: InteractionOpsStatus;
  gates: ComputerUseStatus | null | undefined;
  readAt: number;
}) {
  const { capacity, sweep, resources, operations, events } = status;
  const full = capacity.live >= capacity.maxLive;
  const lastScan = sweep.lastScan;
  const lastReap = sweep.lastReap;
  return (
    <>
      <div className="device-ops-meta">
        <span>
          本节点 · <Identifier value={capacity.nodeId} />
        </span>
        <span>读取于 {formatFullDateTime(new Date(readAt).toISOString())}</span>
      </div>
      <div className="device-ops-capacity" data-full={full}>
        <strong>
          {full ? '容量已满' : '节点容量'} · {capacity.live} / {capacity.maxLive}
        </strong>
        <span>{full ? '隔离资源仍计入容量，新建资源将被拒绝。' : '隔离资源仍计入容量。'}</span>
      </div>
      {gates !== undefined && <AvailabilityFacts className="device-ops-gates" status={gates} />}
      <dl className="device-ops-facts">
        <div>
          <dt>资源状态</dt>
          <dd>
            {resources.counts
              .map(({ status, count }) => (labels[status] ?? status) + ' ' + count)
              .join(' · ') || '暂无资源'}
          </dd>
        </div>
        <div>
          <dt>操作状态</dt>
          <dd>
            {operations.counts
              .map(({ state, count }) => (labels[state] ?? state) + ' ' + count)
              .join(' · ') || '暂无操作'}
          </dd>
        </div>
        <div>
          <dt>恢复清扫</dt>
          <dd>
            <Disclosure>
              <Disclosure.Summary>
                {sweep.sweepEnabled
                  ? sweep.intervalMs
                    ? '每 ' + sweep.intervalMs / 1000 + ' 秒'
                    : '已启用'
                  : '已停用'}{' '}
                ·{' '}
                {sweep.lastScanAt
                  ? '最近 ' + formatFullDateTime(sweep.lastScanAt).slice(11)
                  : '本进程尚未清扫'}
              </Disclosure.Summary>
              <div className="device-ops-sweep">
                <span>
                  {sweep.providerComposed ? '执行驱动已接入' : '执行驱动未接入'} ·
                  服务重启后清扫统计重置
                </span>
                {lastScan && (
                  <span>
                    过期租约 {lastScan.expiredLeases} · 未知操作 {lastScan.unknownOperations} · 归档{' '}
                    {lastScan.archivedOperations} · 静默待确认 {lastScan.quiescentPendingSurfaces} ·
                    日志确认 {lastScan.settledFromJournal}
                  </span>
                )}
                {lastReap && (
                  <span>
                    候选 {lastReap.candidates} · 回收 {lastReap.reaped} · 隔离{' '}
                    {lastReap.quarantined}
                  </span>
                )}
                <span>
                  计入容量：{capacity.countedStatuses.map((s) => labels[s] ?? s).join('、')}
                </span>
              </div>
            </Disclosure>
          </dd>
        </div>
      </dl>
      {sweep.lastFailure && (
        <ContentState
          tone="warning"
          title="最近一次清扫失败"
          description={formatFullDateTime(sweep.lastFailure.at) + ' · ' + sweep.lastFailure.message}
        />
      )}
      <section className="device-ops-section">
        <h2>存活资源</h2>
        <ResourceList resources={resources.live} />
      </section>
      <section className="device-ops-section">
        <h2>最近诊断</h2>
        {events.length ? (
          <ul className="device-ops-events">
            {events.map((event, i) => (
              <li key={event.time + ':' + event.name + ':' + i}>
                <time dateTime={event.time} title={formatFullDateTime(event.time)}>
                  {formatFullDateTime(event.time).slice(11)}
                </time>
                <span>{labels[event.level] ?? event.level}</span>
                <span>·</span>
                <span title={event.name}>{event.message || event.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <StatusNotice as="p" tone="neutral">
            暂无诊断事件
          </StatusNotice>
        )}
      </section>
    </>
  );
}
