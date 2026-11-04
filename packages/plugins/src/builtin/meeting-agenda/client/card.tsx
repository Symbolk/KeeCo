import type { AgendaRecordingRequest } from './recording-request';
import { Children, type ReactNode } from 'react';
import { CalendarDays } from 'lucide-react';
import {
  agendaProviderLabels,
  type AgendaEvent,
  type AgendaProvider,
  type AgendaSource
} from '@keeco/contracts';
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
  layout?: 'card' | 'row' | 'timeline';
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
  const isMeeting = !!event.joinUrl || source?.provider !== 'keeco';
  const start = event.startsAt ? new Date(event.startsAt) : null;
  const end = event.endsAt ? new Date(event.endsAt) : null;
  const sameDay = start && end && start.toDateString() === end.toDateString();
  const clock = (value: Date) =>
    value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const minutes = start && end ? Math.round((end.getTime() - start.getTime()) / 60000) : 0;
  const clockLine = event.allDay
    ? '全天'
    : start
      ? `${clock(start)}${sameDay && end ? ` – ${clock(end)}` : ''}`
      : '待定';
  const duration =
    !event.allDay && minutes > 0
      ? minutes >= 60
        ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}`
        : `${minutes} 分钟`
      : null;
  const unavailable =
    event.calendarMissing || event.status === 'cancelled' || ended || !source?.enabled;
  const disconnected = source?.connection === 'disconnected' || source?.connection === 'error';
  const providerNames = new Set(providers.map((provider) => agendaProviderLabels[provider]));
  const sourceName = source?.label && !providerNames.has(source.label) ? source.label : undefined;
  const status = event.calendarMissing ? (
    '暂不可用'
  ) : event.status === 'cancelled' ? (
    '已取消'
  ) : ended ? (
    '已结束'
  ) : !source?.enabled ? (
    '来源已停用'
  ) : isMeeting && !event.joinUrl ? (
    '会议链接待确认'
  ) : event.evidence === 'manual' ? (
    '手动整理'
  ) : event.evidence === 'notification' ? (
    '来自通知'
  ) : disconnected ? null : (
    <AgendaSourceStatus source={source} />
  );
  if (layout === 'timeline') {
    return (
      <article
        className={`meeting-agenda-card meeting-agenda-timeline${ended ? ' is-ended' : ''}`}
        aria-label={event.title}
      >
        <div className="meeting-agenda-timeline-time">
          <AgendaProviderLabel providers={providers} />
          <span>{clockLine}</span>
          {duration && <small>{duration}</small>}
          {ended && <span className="meeting-agenda-ended">已结束</span>}
        </div>
        <div className="meeting-agenda-row-title">{title ?? event.title}</div>
        {(Children.toArray(children).length > 0 || (isMeeting && !ended)) && (
          <footer className="meeting-agenda-card-footer">
            <div className="meeting-agenda-actions">
              {isMeeting &&
                !event.joinUrl &&
                !ended &&
                !event.calendarMissing &&
                source?.enabled && <span>缺少会议链接</span>}
              {children}
              {isMeeting && !ended && (
                <OpenMeetingButton
                  eventId={event.id}
                  disabled={!!(busy || unavailable || !event.joinUrl || disconnected)}
                  nativeLaunch={nativeLaunch}
                  title={event.title}
                  onRecord={onRecord}
                  assertActive={assertActive}
                />
              )}
            </div>
          </footer>
        )}
      </article>
    );
  }
  return (
    <article
      className={`meeting-agenda-card${layout === 'row' ? ' meeting-agenda-row' : ''}`}
      aria-label={event.title}
    >
      {layout === 'row' && (
        <div className="meeting-agenda-row-time">
          <span>{clockLine}</span>
          {duration && <small>{duration}</small>}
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
        {disconnected && source && (
          <p className="meeting-agenda-status" role="status" data-tone="attention">
            {sourceName ? <>{sourceName} · </> : null}
            <AgendaSourceStatus source={source} />
          </p>
        )}
        {status && (
          <p
            className="meeting-agenda-status"
            data-tone={
              unavailable
                ? 'muted'
                : disconnected || (isMeeting && !event.joinUrl)
                  ? 'attention'
                  : 'ready'
            }
          >
            {status}
          </p>
        )}
        <div className="meeting-agenda-actions">
          {disconnected && source && (
            <Link className="meeting-agenda-recover" to="/session/agenda?tab=sources">
              {source.syncErrorKind === 'network' || source.syncErrorKind === 'provider'
                ? '重试'
                : '重新连接'}
            </Link>
          )}
          {isMeeting && !event.joinUrl && !unavailable && <span>缺少会议链接</span>}
          {children}
          {isMeeting && (
            <OpenMeetingButton
              eventId={event.id}
              disabled={!!(busy || unavailable || !event.joinUrl || disconnected)}
              nativeLaunch={nativeLaunch}
              title={event.title}
              onRecord={onRecord}
              assertActive={assertActive}
            />
          )}
        </div>
      </footer>
    </article>
  );
}
