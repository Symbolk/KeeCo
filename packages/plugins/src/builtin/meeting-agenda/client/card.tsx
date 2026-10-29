import type { AgendaRecordingRequest } from './recording-request';
import type { ReactNode } from 'react';
import { CalendarDays } from 'lucide-react';
import type { AgendaEvent, AgendaProvider, AgendaSource } from '@keeco/contracts';
import { agendaTimeLabel } from './time';
import { AgendaProviderLabel } from './provider-label';
import { OpenMeetingButton } from './open-meeting';
import { Link } from 'react-router-dom';
import { AgendaSourceStatus } from './source-status';

export const agendaHasEnded = (event: AgendaEvent) =>
  !!event.endsAt && Date.parse(event.endsAt) <= Date.now();
export interface AgendaEventCardProps {
  event: AgendaEvent;
  source?: AgendaSource;
  providers: AgendaProvider[];
  title?: ReactNode;
  children?: ReactNode;
  busy?: boolean;
  nativeLaunch?: boolean;
  layout?: 'card' | 'row';
  meetingSession?: boolean;
  onRecord?: (sessionId: string, request: AgendaRecordingRequest) => void;
}
export function AgendaEventCard({
  event,
  source,
  providers,
  title,
  children,
  busy,
  nativeLaunch,
  onRecord,
  layout = 'card',
  assertActive
}: AgendaEventCardProps & { assertActive: () => void }) {
  const ended = agendaHasEnded(event);
  const start = event.startsAt ? new Date(event.startsAt) : null;
  const end = event.endsAt ? new Date(event.endsAt) : null;
  const sameDay = start && end && start.toDateString() === end.toDateString();
  const clock = (value: Date) =>
    value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const minutes = start && end ? Math.round((end.getTime() - start.getTime()) / 60000) : 0;
  const unavailable =
    event.calendarMissing || event.status === 'cancelled' || ended || !source?.enabled;
  const disconnected = source?.connection === 'disconnected' || source?.connection === 'error';
  const status = event.calendarMissing ? (
    '暂不可用'
  ) : event.status === 'cancelled' ? (
    '已取消'
  ) : ended ? (
    '已结束'
  ) : !source?.enabled ? (
    '来源已停用'
  ) : !event.joinUrl ? (
    '会议链接待确认'
  ) : event.evidence === 'manual' ? (
    '手动整理'
  ) : event.evidence === 'notification' ? (
    '来自通知'
  ) : disconnected ? null : (
    <AgendaSourceStatus source={source} />
  );
  return (
    <article
      className={`meeting-agenda-card${layout === 'row' ? ' meeting-agenda-row' : ''}`}
      aria-label={event.title}
    >
      {layout === 'row' && (
        <div className="meeting-agenda-row-time">
          <span>
            {event.allDay
              ? '全天'
              : start
                ? `${clock(start)}${sameDay && end ? ` – ${clock(end)}` : ''}`
                : '待定'}
          </span>
          {!event.allDay && minutes > 0 && (
            <small>
              {minutes >= 60
                ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}`
                : `${minutes} 分钟`}
            </small>
          )}
        </div>
      )}
      <div className="meeting-agenda-card-content">
        <AgendaProviderLabel providers={providers} />
        {layout === 'row' ? (
          <div className="meeting-agenda-row-title">{title ?? event.title}</div>
        ) : (
          <h3>{title ?? event.title}</h3>
        )}
        {(layout !== 'row' || !sameDay || event.allDay) && (
          <div className="meeting-agenda-time">
            <CalendarDays size={15} aria-hidden="true" />
            <span>{agendaTimeLabel(event)}</span>
          </div>
        )}
      </div>
      <footer className="meeting-agenda-card-footer">
        {disconnected && (
          <p className="meeting-agenda-status" role="status" data-tone="attention">
            {source.label} · <AgendaSourceStatus source={source} />
            <Link to="/session/agenda?tab=sources">
              {source.syncErrorKind === 'network' || source.syncErrorKind === 'provider'
                ? '重试'
                : '重新连接'}
            </Link>
          </p>
        )}
        {status && (
          <p
            className="meeting-agenda-status"
            data-tone={
              unavailable ? 'muted' : disconnected || !event.joinUrl ? 'attention' : 'ready'
            }
          >
            {status}
          </p>
        )}
        <div className="meeting-agenda-actions">
          {!event.joinUrl && !unavailable && <span>缺少会议链接</span>}
          {children}
          <OpenMeetingButton
            eventId={event.id}
            disabled={!!(busy || unavailable || !event.joinUrl || disconnected)}
            nativeLaunch={nativeLaunch}
            title={event.title}
            onRecord={onRecord}
            assertActive={assertActive}
          />
        </div>
      </footer>
    </article>
  );
}
