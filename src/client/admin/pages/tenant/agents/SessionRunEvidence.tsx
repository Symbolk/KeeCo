import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Button, Tag } from '@keeco/components/basic';
import { formatFullDateTime } from '@keeco/shared/domain';
import { presentMonitorEvent, type MonitorEvent } from './sessionMonitorEvents';

export function SessionRunEvidence({
  events,
  runIds,
  onAuthorization,
  requestHref,
  requestState
}: {
  events: MonitorEvent[];
  runIds: string[];
  onAuthorization: (runId: string, callId: string) => void;
  requestHref: (id: string) => string;
  requestState: { sessionMonitor: string; sessionMonitorSearch: string; monitorRunList?: string };
}) {
  const requests = new Map(
    events.flatMap((e) => (e.requestFacts ?? []).map((r) => [r.id, r] as const))
  );
  const known = [...requests.values()].every((r) => r.input !== null && r.output !== null);
  return (
    <section className="session-monitor-stream" aria-label="会话执行记录">
      {events.map((e, index) => {
        const view = presentMonitorEvent(e);
        return (
          <Fragment key={e.seq}>
            {e.runId && events[index - 1]?.runId !== e.runId && (
              <strong className="session-monitor-round">第 {runIds.indexOf(e.runId) + 1} 轮</strong>
            )}
            <article className="session-monitor-event">
              <div className="session-monitor-event-summary" data-kind={e.kind}>
                <strong>{view.title}</strong>
                {e.at && <time dateTime={e.at}>{formatFullDateTime(e.at)}</time>}
                {e.kind && (
                  <span className="session-monitor-meta">
                    {e.kind === 'model' ? '模型' : e.kind === 'tool' ? '工具' : view.state}
                  </span>
                )}
              </div>
              <div className="session-monitor-event-evidence">
                <header>
                  {e.name && <strong>{e.name}</strong>}
                  {view.badge && (
                    <Tag
                      color={
                        e.approval === 'rejected'
                          ? 'error'
                          : e.approval === 'approved'
                            ? 'success'
                            : 'warning'
                      }
                    >
                      {view.badge}
                    </Tag>
                  )}
                  {view.state && <span>{view.state}</span>}
                </header>
                {e.note && <p className="session-monitor-note">{e.note}</p>}
                {e.kind === 'tool' && e.approval && e.callId && e.runId && (
                  <Button type="link" onClick={() => onAuthorization(e.runId!, e.callId!)}>
                    查看工具授权
                  </Button>
                )}
                {e.requests.map((id) => {
                  const r = requests.get(id);
                  return (
                    <div key={id} className="session-monitor-request">
                      <Link to={requestHref(id)} state={requestState}>
                        请求 {id}
                      </Link>
                      {r && (
                        <span>
                          {r.model ?? '模型未记录'} · 输入 {r.input ?? '未返回'} · 输出{' '}
                          {r.output ?? '未返回'}
                        </span>
                      )}
                    </div>
                  );
                })}
                {e.kind === 'model' && !e.requests.length && (
                  <span className="session-monitor-meta">尚无关联请求记录</span>
                )}
              </div>
            </article>
          </Fragment>
        );
      })}
      {!!requests.size && (
        <footer className="session-monitor-meta">
          已显示 {requests.size} 个模型请求 ·{' '}
          {known
            ? '已显示请求共 ' +
              [...requests.values()].reduce((sum, r) => sum + (r.input ?? 0) + (r.output ?? 0), 0) +
              ' Token'
            : '计量未齐，不计算合计'}
        </footer>
      )}
    </section>
  );
}
