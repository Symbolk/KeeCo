import type { CollaborationRuntimeStatus } from '@tlaic/shared/api';
import { useCollaborationRuntimeStatus } from '@tlaic/shared/hooks';
import './SystemOverview.css';

const runtimeStates: Record<CollaborationRuntimeStatus, { label: string; tone: string }> = {
  connected: { label: '已连接', tone: 'ready' },
  connecting: { label: '连接中', tone: 'pending' },
  reconnecting: { label: '重连中', tone: 'pending' },
  degraded: { label: '连接不稳定', tone: 'warning' },
  disconnected: { label: '未连接', tone: 'offline' }
};

export function SystemOverview({ signedIn }: { signedIn: boolean }) {
  const connection = useCollaborationRuntimeStatus(signedIn);
  const state = signedIn ? runtimeStates[connection] : { label: '未登录', tone: 'offline' };
  return (
    <section className="system-overview" aria-label="系统概览" title="运行时的实时连接状态">
      <span className="system-overview-label">系统概览</span>
      <span
        className="system-overview-status"
        data-tone={state.tone}
        role="status"
        aria-label={`运行时连接：${state.label}`}
      >
        <i aria-hidden="true" />
        {state.label}
      </span>
    </section>
  );
}
