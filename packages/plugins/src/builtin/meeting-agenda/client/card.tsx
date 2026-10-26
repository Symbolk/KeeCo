import type { AgendaRecordingRequest } from './recording-request';
import type { ReactNode } from 'react';
import { CalendarDays } from 'lucide-react';
import type { AgendaEvent, AgendaProvider, AgendaSource } from '@keeco/contracts';
import { agendaTimeLabel } from './time';
import { AgendaProviderLabel } from './provider-label';
import { OpenMeetingButton } from './open-meeting';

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
  const unavailable =
    event.calendarMissing || event.status === 'cancelled' || ended || !source?.enabled;
  const disconnected = source?.connection === 'disconnected' || source?.connection === 'error';
  const status = event.calendarMissing
    ? '暂不可用'
    : event.status === 'cancelled'
      ? '已取消'
      : ended
        ? '已结束'
        : !source?.enabled
          ? '来源已停用'
          : source.connection === 'disconnected'
            ? '连接已断开'
            : source.connection === 'error'
              ? '同步失败'
              : !event.joinUrl
                ? '会议链接待确认'
                : event.evidence === 'manual'
                  ? '手动整理'
                  : event.evidence === 'notification'
                    ? '来自通知'
                    : '已同步';
  return (
    <article
      className={`meeting-agenda-card${layout === 'row' ? ' meeting-agenda-row' : ''}`}
      aria-label={event.title}
    >
      {layout === 'row' && (
        <div className="meeting-agenda-row-time">
          {event.allDay
            ? '全天'
            : event.startsAt
              ? new Date(event.startsAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false
                })
              : '待定'}
        </div>
      )}
      <div className="meeting-agenda-card-content">
        <AgendaProviderLabel providers={providers} />
        {layout === 'row' ? (
          <div className="meeting-agenda-row-title">{title ?? event.title}</div>
        ) : (
          <h3>{title ?? event.title}</h3>
        )}
        <div className="meeting-agenda-time">
          <CalendarDays size={15} aria-hidden="true" />
          <span>{agendaTimeLabel(event)}</span>
        </div>
      </div>
      <footer className="meeting-agenda-card-footer">
        <p
          className="meeting-agenda-status"
          data-tone={unavailable ? 'muted' : disconnected || !event.joinUrl ? 'attention' : 'ready'}
        >
          {status}
        </p>
        <div className="meeting-agenda-actions">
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
