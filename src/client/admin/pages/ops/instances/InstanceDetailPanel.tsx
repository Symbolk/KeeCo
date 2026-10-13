/**
 * 右面板：选中实例的详情 —— 基本信息 / 容器卡 / 监控（3 图）/ 操作 / 事件与审计。
 */
import {
  Button,
  Card,
  Descriptions,
  Empty,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography
} from '@keeco/components/basic';
import { Download, Power, Terminal } from 'lucide-react';
import type { OpsAuditTrailRow, OpsInstanceRow, OpsRuntimeEvent } from '@keeco/shared/api';
import { CopyableText } from '@keeco/components/basic';
import { InstanceMonitorCharts } from './InstanceMonitorCharts';
import {
  auditTimeline,
  compactDate,
  egressModeLabel,
  eventLevelMeta,
  runtimeEventTitle,
  secretStatusLabel,
  statusTag
} from './textHelpers';

const { Text } = Typography;

export type InstanceAction = { kind: 'terminal' } | { kind: 'logs' } | { kind: 'forceStop' };

export function InstanceDetailPanel({
  instance,
  events,
  auditTrail,
  onAction
}: {
  instance: OpsInstanceRow | null;
  events: OpsRuntimeEvent[];
  auditTrail: OpsAuditTrailRow[];
  onAction: (action: InstanceAction) => void;
}) {
  if (!instance) {
    return (
      <div className="instances-right instances-right-empty">
        <Empty description="从左侧选择一个实例查看详情" />
      </div>
    );
  }

  const instanceEvents = events.filter((event) => event.resourceId === instance.id).slice(0, 6);

  return (
    <div className="instances-right">
      <Card size="small" className="instances-card">
        <div className="instances-head">
          <div>
            <div className="instances-head-id">
              <CopyableText strong value={instance.id} />
            </div>
            <div className="instances-head-meta">
              {instance.tenantName ? `${instance.tenantName} · ` : ''}
              {instance.ownerLabel || instance.ownerUserId}
              {instance.agentName ? ` · Agent: ${instance.agentName}` : ''}
            </div>
          </div>
          <Space wrap size={4}>
            {statusTag(instance.observedState)}
            {instance.scheduleStatus ? statusTag(instance.scheduleStatus) : null}
          </Space>
        </div>

        <Descriptions column={2} size="small" className="instances-descriptions">
          <Descriptions.Item label="镜像">
            <Text ellipsis style={{ maxWidth: 320 }} title={instance.image}>
              {instance.image || '-'}
            </Text>
          </Descriptions.Item>
          <Descriptions.Item label="运行时">
            {instance.runtimeProvider || instance.runtime || '-'}
          </Descriptions.Item>
          <Descriptions.Item label="规格">
            {instance.resourceProfile ||
              `${instance.cpuUnits} 核 / ${instance.memoryMb} MB / ${instance.diskGb} GB`}
          </Descriptions.Item>
          <Descriptions.Item label="稳定路由">
            {instance.stableUrl ? <CopyableText value={instance.stableUrl} fallback="-" /> : '-'}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card
        size="small"
        className="instances-card"
        title="容器"
        extra={instance.containerId ? <Tag color="blue">容器已就绪</Tag> : null}
      >
        <Descriptions column={2} size="small" className="instances-descriptions">
          <Descriptions.Item label="容器 ID">
            {instance.containerName ? (
              <CopyableText value={instance.containerId || instance.containerName} />
            ) : (
              <CopyableText value={instance.containerId} fallback="-" />
            )}
          </Descriptions.Item>
          <Descriptions.Item label="数据卷">
            {instance.dataVolumeName ? (
              <CopyableText value={instance.dataVolumeName} fallback="-" />
            ) : (
              '-'
            )}
          </Descriptions.Item>
          <Descriptions.Item label="网络">
            {egressModeLabel(instance.networkPolicy.egressMode)} ·{' '}
            {instance.networkPolicy.privateCidr || '-'}
          </Descriptions.Item>
          <Descriptions.Item label="挂载凭据">
            <Space wrap size={4}>
              {instance.mountedSecrets.length === 0
                ? '-'
                : instance.mountedSecrets.map((secret) => (
                    <Tag key={secret.name} color="purple">
                      {secret.name}：{secretStatusLabel(secret.status)}
                    </Tag>
                  ))}
            </Space>
          </Descriptions.Item>
        </Descriptions>
        <div className="instances-head-actions">
          <Tooltip title="申请终端访问">
            <Button icon={<Terminal size={15} />} onClick={() => onAction({ kind: 'terminal' })}>
              终端
            </Button>
          </Tooltip>
          <Tooltip title="导出实例日志">
            <Button icon={<Download size={15} />} onClick={() => onAction({ kind: 'logs' })}>
              导出日志
            </Button>
          </Tooltip>
          <Tooltip title="强制停止实例">
            <Button
              danger
              icon={<Power size={15} />}
              onClick={() => onAction({ kind: 'forceStop' })}
            >
              强制停止
            </Button>
          </Tooltip>
        </div>
      </Card>

      <Card size="small" className="instances-card" title="监控">
        <InstanceMonitorCharts />
      </Card>

      <Card size="small" className="instances-card">
        <Tabs
          size="small"
          items={[
            {
              key: 'events',
              label: `运行事件（${instance.eventCount}）`,
              children:
                instanceEvents.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无运行事件" />
                ) : (
                  <div className="instances-events">
                    {instanceEvents.map((event) => {
                      const meta = eventLevelMeta(event.level);
                      return (
                        <div key={event.id} className="instances-event">
                          <Tag color={meta.color}>{meta.label}</Tag>
                          <div className="instances-event-body">
                            <div
                              className="instances-event-title"
                              title={`原始事件：${event.event}`}
                            >
                              {runtimeEventTitle(event)}
                            </div>
                            <div className="instances-event-meta">
                              {compactDate(event.createdAt)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
            },
            {
              key: 'audit',
              label: `审计（${instance.auditCount}）`,
              children: auditTimeline(auditTrail, instance.id)
            }
          ]}
        />
      </Card>

      <div className="instances-detail-footer">
        <span className="instances-detail-footer-time">
          最近活跃：{compactDate(instance.lastActiveAt)} · 创建于 {compactDate(instance.createdAt)}
        </span>
      </div>
    </div>
  );
}
