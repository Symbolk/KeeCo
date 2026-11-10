/**
 * 「实例与容器」页面文本/展示辅助（自旧 InstancesRuntimeGovernancePage 迁移，行为保持一致）。
 */
import { CopyableText, StatusTag } from '@keeco/components/basic';
import { Timeline, Typography, Space } from '@keeco/components/basic';
import type { AuditEntry, OpsAuditTrailRow, OpsRuntimeEvent } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import { buildAuditActivitySummary } from '../../shared/auditDisplay';

const { Text } = Typography;

export function compactDate(value?: string) {
  if (!value) return '-';
  return formatFullDateTime(value);
}

const EVENT_LEVEL_META: Record<string, { label: string; color: string }> = {
  error: { label: '错误', color: 'red' },
  warning: { label: '警告', color: 'orange' },
  info: { label: '信息', color: 'blue' },
  critical: { label: '严重', color: 'red' },
  normal: { label: '正常', color: 'green' }
};

export function eventLevelMeta(level: string) {
  return EVENT_LEVEL_META[level] ?? { label: '未知等级', color: 'default' };
}

const EVENT_TYPE_LABELS: Record<string, string> = {
  instance: '实例运行时',
  agent: '智能体运行时',
  apiGateway: 'API 网关',
  audit: '操作审计'
};

export function eventTypeLabel(type: string) {
  return EVENT_TYPE_LABELS[type] ?? '其他事件';
}

const RUNTIME_EVENT_LABELS: Record<string, string> = {
  created: '实例已创建',
  starting: '实例启动中',
  started: '实例已启动',
  running: '实例运行中',
  restarted: '实例已重启',
  recreated: '实例已重建',
  stopping: '实例停止中',
  stopped: '实例已停止',
  suspended: '实例已挂起',
  resumed: '实例已恢复',
  queued: '实例排队中',
  scheduled: '实例已调度',
  degraded: '实例性能下降',
  unhealthy: '实例异常',
  failed: '实例运行失败',
  evicted: '实例被驱逐',
  missing: '实例缺失',
  recovering: '实例恢复中',
  gatewayRequestCompleted: '网关请求成功',
  gatewayRequestFailed: '网关请求失败'
};

export function runtimeEventTitle(record: OpsRuntimeEvent) {
  const mapped = RUNTIME_EVENT_LABELS[record.event];
  if (mapped) return mapped;
  if (record.eventType === 'audit') {
    return buildAuditActivitySummary({
      id: record.id,
      action: record.event,
      resourceType: record.resourceType,
      resourceId: record.resourceId,
      payload: record.payload,
      createdAt: record.createdAt
    } as AuditEntry).title;
  }
  return record.event || '运行事件';
}

const SECRET_STATUS_LABELS: Record<string, string> = {
  redacted: '已脱敏',
  mounted: '已挂载',
  active: '生效中',
  missing: '缺失',
  pending: '待挂载',
  expired: '已过期'
};

export function secretStatusLabel(status?: string) {
  if (!status) return '未知';
  return SECRET_STATUS_LABELS[status] ?? status;
}

const EGRESS_MODE_LABELS: Record<string, string> = {
  restricted: '受限出网',
  open: '放行出网',
  none: '禁止出网',
  proxy: '代理出网',
  allowlist: '白名单出网'
};

export function egressModeLabel(mode?: string) {
  if (!mode) return '—';
  return EGRESS_MODE_LABELS[mode] ?? mode;
}

export function statusTag(value?: string) {
  if (!value) return null;
  return <StatusTag value={value} />;
}

export function auditTimeline(items: OpsAuditTrailRow[], resourceId?: string) {
  const scoped = resourceId ? items.filter((item) => item.resourceId === resourceId) : items;
  return (
    <Timeline
      items={scoped.slice(0, 8).map((item) => {
        const activity = buildAuditActivitySummary(item);
        return {
          color: activity.tone,
          content: (
            <Space orientation="vertical" size={2}>
              <Text strong title={`原始动作：${activity.action}`}>
                {activity.title}
              </Text>
              <Text type="secondary">
                {compactDate(item.createdAt)} ·{' '}
                <CopyableText value={item.actorEmail || item.actorId} fallback="-" />
              </Text>
            </Space>
          )
        };
      })}
    />
  );
}
