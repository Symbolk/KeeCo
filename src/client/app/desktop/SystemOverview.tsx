import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@tlaic/shared/api';
import './SystemOverview.css';

export function SystemOverview({ signedIn }: { signedIn: boolean }) {
  // Unified Sessions use HTTP/SSE. The retired collaboration socket is not
  // evidence of their availability and must not be opened by the desktop.
  const readiness = useQuery({
    queryKey: ['system-readiness'],
    queryFn: ({ signal }) => apiGet<{ ready: boolean }>('/health/ready', { signal }),
    enabled: signedIn,
    retry: false,
    refetchInterval: 30_000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always'
  });
  const state = !signedIn
    ? { label: '未登录', tone: 'offline' }
    : readiness.isPending
      ? { label: '检查中', tone: 'pending' }
      : readiness.isError || readiness.data?.ready !== true
        ? { label: '服务暂不可用', tone: 'warning' }
        : { label: '服务可用', tone: 'ready' };
  return (
    <section
      className="system-overview"
      aria-label="系统概览"
      title="服务就绪状态，每 30 秒检查一次"
    >
      <span className="system-overview-label">系统概览</span>
      <span
        className="system-overview-status"
        data-tone={state.tone}
        role="status"
        aria-label={`服务状态：${state.label}`}
      >
        <i aria-hidden="true" />
        {state.label}
      </span>
    </section>
  );
}
