import { ContentState } from '@keeco/components/basic/ContentState';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Space, Table, Tag, Typography } from '@keeco/components/basic';
import { ProPageContainer } from '@keeco/components/advanced';
import { RefreshCcw } from 'lucide-react';
import { interactionOpsApi, type InteractionOpsStatus } from '../../../shared/api/interactions';
import { formatFullDateTime } from '@keeco/shared/domain';
import './InteractionOpsPage.css';

/**
 * WP12 步骤 5 运维页 —— 交互资源（浏览器/桌面）租户运维面。
 *
 * 数据全部来自 GET /api/v1/interactions/ops/status 的服务端聚合：
 * - 权限归属：哪个账号持有哪些存活资源（含隔离/失败原因）；
 * - 健康：恢复清扫留账（过期租约、未知操作、孤儿收割、隔离残留）；
 * - 容量：节点存活资源 vs 上限（隔离行计入——泄漏的会话必须挡新工作）；
 * - 错误：最近 interaction 诊断事件。
 *
 * 失败诚实呈现：请求失败时显示错误，绝不渲染“一切正常”的假状态。
 */
const { Text } = Typography;

const STATUS_COLORS: Record<string, string> = {
  provisioning: 'processing',
  ready: 'success',
  active: 'success',
  draining: 'warning',
  quarantined: 'error',
  unavailable: 'error',
  closed: 'default'
};

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

function CountTags({ counts }: { counts: Array<{ key: string; count: number }> }) {
  if (counts.length === 0) return <Text type="secondary">无</Text>;
  return (
    <Space wrap size={4}>
      {counts.map((entry) => (
        <Tag key={entry.key}>
          {entry.key} × {entry.count}
        </Tag>
      ))}
    </Space>
  );
}

export default function TenantInteractionOpsPage() {
  const [status, setStatus] = useState<InteractionOpsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await interactionOpsApi.status());
    } catch (cause) {
      setStatus(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (error || (!status && loading))
    return (
      <ContentState
        layout="fill"
        busy={loading}
        tone={error ? 'error' : 'neutral'}
        title={error ? '无法加载交互运维状态' : '正在加载交互运维状态'}
        description={error ? '当前无法读取运行状态，请稍后重试。' : undefined}
        actions={
          error ? (
            <Button type="text" onClick={() => void refresh()}>
              重试
            </Button>
          ) : undefined
        }
      />
    );

  return (
    <ProPageContainer surface="admin" className="tenant-interaction-ops-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Space>
          <Button icon={<RefreshCcw size={14} />} loading={loading} onClick={() => void refresh()}>
            刷新
          </Button>
          <Text type="secondary">
            数据来自服务端精确聚合；清扫留账为进程内事实（重启后归零呈现）。
          </Text>
        </Space>

        {error ? (
          <Alert
            type="error"
            showIcon
            message="无法加载交互运维状态"
            description={`${error}——此时不展示任何“正常”状态。`}
          />
        ) : status ? (
          <>
            {status.sweep.lastFailure ? (
              <Alert
                type="warning"
                showIcon
                message={`最近一次清扫失败（${formatFullDateTime(status.sweep.lastFailure.at)}）`}
                description={status.sweep.lastFailure.message}
              />
            ) : null}

            <div className="ix-ops-grid">
              <div className="ix-ops-card">
                <Text strong>健康（恢复清扫）</Text>
                <div className="ix-ops-lines">
                  <span>
                    清扫：
                    {status.sweep.sweepEnabled
                      ? `每 ${Math.round((status.sweep.intervalMs ?? 0) / 1000)}s`
                      : '已停用'}
                    {status.sweep.providerComposed ? '' : '（无 provider 组合）'}
                  </span>
                  <span>
                    最近扫描：
                    {status.sweep.lastScanAt
                      ? formatFullDateTime(status.sweep.lastScanAt)
                      : '本进程尚未清扫'}
                  </span>
                  {status.sweep.lastScan ? (
                    <span>
                      过期租约 {status.sweep.lastScan.expiredLeases} · 未知操作{' '}
                      {status.sweep.lastScan.unknownOperations} · 归档{' '}
                      {status.sweep.lastScan.archivedOperations} · 静默待确认{' '}
                      {status.sweep.lastScan.quiescentPendingSurfaces}
                    </span>
                  ) : null}
                  {status.sweep.lastReap ? (
                    <span>
                      最近收割：候选 {status.sweep.lastReap.candidates} · 回收{' '}
                      {status.sweep.lastReap.reaped} · 隔离 {status.sweep.lastReap.quarantined}（A20
                      残留不视为释放）
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="ix-ops-card">
                <Text strong>容量（本节点）</Text>
                <div className="ix-ops-lines">
                  <span>
                    存活 {status.capacity.live} / 上限 {status.capacity.maxLive}
                    {status.capacity.live >= status.capacity.maxLive ? (
                      <Tag color="error">已满：新开将被拒绝</Tag>
                    ) : null}
                  </span>
                  <span>
                    计入状态：
                    <CountTags
                      counts={status.capacity.countedStatuses.map((key) => ({ key, count: 1 }))}
                    />
                  </span>
                  <span>节点 {shortId(status.capacity.nodeId)}</span>
                </div>
              </div>
              <div className="ix-ops-card">
                <Text strong>资源 / 操作分布</Text>
                <div className="ix-ops-lines">
                  <span>
                    资源状态：
                    <CountTags
                      counts={status.resources.counts.map((row) => ({
                        key: row.status,
                        count: row.count
                      }))}
                    />
                  </span>
                  <span>
                    操作状态：
                    <CountTags
                      counts={status.operations.counts.map((row) => ({
                        key: row.state,
                        count: row.count
                      }))}
                    />
                  </span>
                </div>
              </div>
            </div>

            <Table
              rowKey="resourceId"
              size="small"
              loading={loading}
              dataSource={status.resources.live}
              pagination={false}
              locale={{ emptyText: '当前工作区没有存活交互资源' }}
              columns={[
                { title: '资源', dataIndex: 'resourceId', render: (id: string) => shortId(id) },
                { title: '类型', dataIndex: 'kind' },
                {
                  title: '状态',
                  dataIndex: 'status',
                  render: (value: string) => (
                    <Tag color={STATUS_COLORS[value] ?? 'default'}>{value}</Tag>
                  )
                },
                {
                  title: '归属账号',
                  dataIndex: 'ownerAccountId',
                  render: (id: string) => shortId(id)
                },
                { title: '工作区', dataIndex: 'workspaceId', render: (id: string) => shortId(id) },
                {
                  title: '更新时间',
                  dataIndex: 'updatedAt',
                  render: (at: string) => formatFullDateTime(at)
                },
                {
                  title: '原因',
                  dataIndex: 'statusReason',
                  render: (reason: string | null) =>
                    reason ? <Text type="warning">{reason}</Text> : <Text type="secondary">—</Text>
                }
              ]}
            />

            <Table
              rowKey={(row) => `${row.time}:${row.name}`}
              size="small"
              dataSource={status.events}
              pagination={false}
              locale={{ emptyText: '最近无 interaction 诊断事件' }}
              columns={[
                {
                  title: '级别',
                  dataIndex: 'level',
                  render: (level: string) => (
                    <Tag
                      color={level === 'error' ? 'error' : level === 'warn' ? 'warning' : 'default'}
                    >
                      {level}
                    </Tag>
                  )
                },
                { title: '事件', dataIndex: 'name' },
                { title: '详情', dataIndex: 'message' },
                { title: '时间', dataIndex: 'time', render: (at: string) => formatFullDateTime(at) }
              ]}
            />
          </>
        ) : loading ? (
          <Text type="secondary">加载中…</Text>
        ) : null}
      </Space>
    </ProPageContainer>
  );
}
