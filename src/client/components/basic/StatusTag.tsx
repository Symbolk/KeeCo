import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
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
  get invited() {
    return interfaceCopy('邀请中');
  },
  get none() {
    return interfaceCopy('无');
  },
  get active() {
    return interfaceCopy('启用');
  },
  get inactive() {
    return interfaceCopy('未激活');
  },
  get paused() {
    return interfaceCopy('已暂停');
  },
  get suspended() {
    return interfaceCopy('已冻结');
  },
  get archived() {
    return interfaceCopy('已归档');
  },
  get expired() {
    return interfaceCopy('已过期');
  },
  get enabled() {
    return interfaceCopy('启用');
  },
  get disabled() {
    return interfaceCopy('停用');
  },
  get connected() {
    return interfaceCopy('已连接');
  },
  get warning() {
    return interfaceCopy('需关注');
  },
  get running() {
    return interfaceCopy('运行中');
  },
  get starting() {
    return interfaceCopy('启动中');
  },
  get creating() {
    return interfaceCopy('创建中');
  },
  get stopping() {
    return interfaceCopy('停止中');
  },
  get stopped() {
    return interfaceCopy('已停止');
  },
  get degraded() {
    return interfaceCopy('性能下降');
  },
  get scheduled() {
    return interfaceCopy('已调度');
  },
  get queued() {
    return interfaceCopy('排队中');
  },
  get rejected() {
    return interfaceCopy('已拒绝');
  },
  get evicted() {
    return interfaceCopy('已驱逐');
  },
  get failed() {
    return interfaceCopy('失败');
  },
  get missing() {
    return interfaceCopy('缺失');
  },
  get unhealthy() {
    return interfaceCopy('异常');
  },
  get unknown() {
    return interfaceCopy('未知状态');
  },
  get recovering() {
    return interfaceCopy('恢复中');
  },
  get ready() {
    return interfaceCopy('可执行');
  },
  get needs_resolution() {
    return interfaceCopy('待解析');
  },
  get revoked() {
    return interfaceCopy('已撤销');
  },
  get not_created() {
    return interfaceCopy('尚无 Revision');
  }
};

export function StatusTag({ value }: { value: string }) {
  useInterfaceLanguage();
  const { t } = useTranslation();
  const key = `status.${value}`;
  const label = t(key);
  return (
    <Tag color={statusColor[value] ?? 'default'}>
      {label === key ? (fallbackStatusLabel[value] ?? interfaceCopy('未知状态')) : label}
    </Tag>
  );
}
