import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Check, CircleAlert, CircleHelp, Clock3, Loader2, Pause } from 'lucide-react';
import type { ConversationNode } from '@keeco/session/conversation';
import type { SessionProcess } from '@keeco/contracts';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import './conversation.css';

export function processStatusLabel(status: SessionProcess['status']): string {
  return interfaceCopy(
    {
      pending: '等待开始',
      running: '进行中',
      waiting: '等待处理',
      succeeded: '已完成',
      failed: '执行失败',
      cancelled: '已取消',
      unknown: '状态待确认'
    }[status]
  );
}
const icons = {
  pending: Clock3,
  running: Loader2,
  waiting: Pause,
  succeeded: Check,
  failed: CircleAlert,
  cancelled: Pause,
  unknown: CircleHelp
};

/** A safe generic renderer survives unloading a business definition. */
export function ProcessNodeContent({
  node,
  detailsOnly = false
}: {
  node: ConversationNode;
  detailsOnly?: boolean;
}) {
  const p = node.process;
  const Icon = icons[p.status];
  return (
    <div className="sess-process-node" data-state={p.status}>
      {!detailsOnly ? (
        <div className="sess-process-node-heading">
          <Icon
            size={14}
            aria-hidden
            className={p.status === 'running' ? 'sess-spinner' : undefined}
          />
          <span>{p.title}</span>
          <span className="sess-process-node-status">{processStatusLabel(p.status)}</span>
        </div>
      ) : null}
      {p.summary ? <p className="sess-process-node-summary">{p.summary}</p> : null}
      {p.outcome === 'overridden' ? (
        <p>{interfaceCopy('配置已保存，当前被其他配置覆盖。')}</p>
      ) : null}
      {p.outcome === 'restart-required' ? <p>{interfaceCopy('配置已保存，重启后生效。')}</p> : null}
      {p.nextStep ? <p>{p.nextStep}</p> : null}
      {node.projectionError ? (
        <StatusNotice as="p" tone="warning" className="sess-muted">
          {interfaceCopy('专用展示暂不可用，正在显示已记录的状态。')}
        </StatusNotice>
      ) : null}
    </div>
  );
}
