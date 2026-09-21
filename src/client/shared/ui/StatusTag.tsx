import { Tag } from 'antd';
import { useTranslation } from 'react-i18next';

const statusColor: Record<string, string> = {
  invited: 'blue',
  none: 'default',
  active: 'green',
  inactive: 'default',
  paused: 'gold',
  suspended: 'red',
  archived: 'default',
  expired: 'orange',
  enabled: 'green',
  disabled: 'default',
  connected: 'green',
  warning: 'gold',
  running: 'green',
  starting: 'blue',
  creating: 'blue',
  stopping: 'gold',
  stopped: 'default',
  degraded: 'orange',
  scheduled: 'blue',
  queued: 'gold',
  rejected: 'red',
  evicted: 'red',
  failed: 'red',
  missing: 'red',
  unhealthy: 'red',
  unknown: 'default',
  recovering: 'gold',
  ready: 'green',
  needs_resolution: 'gold',
  revoked: 'red',
  not_created: 'default'
};

const fallbackStatusLabel: Record<string, string> = {
  invited: '邀请中',
  none: '无',
  active: '启用',
  inactive: '未激活',
  paused: '已暂停',
  suspended: '已冻结',
  archived: '已归档',
  expired: '已过期',
  enabled: '启用',
  disabled: '停用',
  connected: '已连接',
  warning: '需关注',
  running: '运行中',
  starting: '启动中',
  creating: '创建中',
  stopping: '停止中',
  stopped: '已停止',
  degraded: '性能下降',
  scheduled: '已调度',
  queued: '排队中',
  rejected: '已拒绝',
  evicted: '已驱逐',
  failed: '失败',
  missing: '缺失',
  unhealthy: '异常',
  unknown: '未知状态',
  recovering: '恢复中',
  ready: '可执行',
  needs_resolution: '待解析',
  revoked: '已撤销',
  not_created: '尚无 Revision'
};

export function StatusTag({ value }: { value: string }) {
  const { t } = useTranslation();
  const key = `status.${value}`;
  const label = t(key);
  return (
    <Tag color={statusColor[value] ?? 'default'}>
      {label === key ? (fallbackStatusLabel[value] ?? '未知状态') : label}
    </Tag>
  );
}
