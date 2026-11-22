import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api';
import { Link, useSearchParams } from 'react-router-dom';
import type { AgendaSnapshot } from '@keeco/contracts';
import { HomeCalendar, dateKey, eventOnDate, validHomeDate, weekStart } from './HomeCalendar';
import { groupAgendaOccurrences } from '@keeco/plugins/agenda/occurrences';
import { MeetingAgendaCard } from '@keeco/plugins/agenda/client';
import { useState } from 'react';
import { Button } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { HomeTodos, useHomeTodos } from '@keeco/plugins/todos/client/HomeTodos';
/** Hosts without the agenda/attention dashboard still expose the same real todo application. */
export function TodoHomeSection({ active = true }: { active?: boolean }) {
  const { user, status } = useAuth(),
    identity = `${authSubjectId(user)}:${user?.tenantId}:${user?.id}`;
  const enabled = active && status === 'authenticated';
  const query = useHomeTodos(identity, enabled),
    [adding, setAdding] = useState(false),
    [params, setParams] = useSearchParams();
  const open = params.get('homeView') === 'todos';
  const calendar = useQuery({
    queryKey: ['home-dashboard', identity, 'agenda'],
    queryFn: ({ signal }) => apiGet<AgendaSnapshot>('/api/v1/meeting-agenda', { signal }),
    enabled: enabled && !open,
    retry: false
  });
  const today = dateKey(new Date()),
    day = validHomeDate(params.get('homeDay')) ?? today,
    start = validHomeDate(params.get('homeStart')) ?? weekStart(day);
  const sources = new Map(calendar.data?.sources.map((source) => [source.id, source]));
  const occurrences = calendar.data
    ? groupAgendaOccurrences(calendar.data.events, calendar.data.sources).filter(
        ({ event }) =>
          event.status === 'scheduled' &&
          !event.calendarMissing &&
          sources.get(event.sourceId)?.enabled
      )
    : [];
  const events = occurrences.map(({ event }) => event);
  const dayOccurrences = occurrences.filter(({ event }) => eventOnDate(event, day));

  const toggle = (show: boolean) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      if (show) next.set('homeView', 'todos');
      else {
        next.delete('homeView');
        next.delete('todoId');
      }
      return next;
    });
  if (open)
    return (
      <section className="keeco-todo-page" aria-label="全部待办">
        <HomeTodos
          identity={identity}
          enabled={enabled}
          adding={false}
          onClose={() => {}}
          onBack={() => toggle(false)}
        />
      </section>
    );
  return (
    <>
      <section className="keeco-todo-section" aria-label="待办">
        <header>
          <h3>
            待办{' '}
            {query.isSuccess && !query.hasNextPage
              ? query.data.pages
                  .flatMap((p) => p.todos)
                  .filter((t) => !t.completed && t.details?.status !== 'cancelled').length
              : ''}
          </h3>
          <Button disabled={!enabled} onClick={() => toggle(true)}>
            全部待办
          </Button>
          <Button disabled={!enabled} color="primary" onClick={() => setAdding(true)}>
            新增待办
          </Button>
        </header>
        <HomeTodos
          key={identity}
          identity={identity}
          enabled={enabled}
          adding={adding}
          onClose={() => setAdding(false)}
          showCompleted={false}
        />
      </section>
      <section className="home-planner" aria-label="日程安排">
        <header className="home-section-header">
          <h2>{day === today ? '今天的安排' : day}</h2>
          <Link to="/session/agenda">全部日程</Link>
          <Link to="/session/agenda?create=1">新增日程</Link>
        </header>
        <HomeCalendar
          events={events}
          start={start}
          today={today}
          selected={day}
          onSelect={(value) =>
            setParams((old) => {
              const next = new URLSearchParams(old);
              if (value) next.set('homeDay', value);
              else next.delete('homeDay');
              return next;
            })
          }
          onStart={(value) =>
            setParams((old) => {
              const next = new URLSearchParams(old);
              next.set('homeStart', value);
              next.set('homeDay', value);
              return next;
            })
          }
        />
        {enabled && calendar.isPending && (
          <StatusNotice as="p" tone="loading" role="status">
            正在读取日程…
          </StatusNotice>
        )}
        {calendar.isError && (
          <StatusNotice as="p" tone="error" role="alert">
            日程读取失败<Button onClick={() => void calendar.refetch()}>重试</Button>
          </StatusNotice>
        )}
        {calendar.isSuccess && !dayOccurrences.length && (
          <StatusNotice as="p" tone="neutral">
            暂无日程
          </StatusNotice>
        )}
        {dayOccurrences.map(({ event, members }) => (
          <MeetingAgendaCard
            key={event.id}
            event={event}
            providers={members.map((member) => sources.get(member.sourceId)!.provider)}
            source={sources.get(event.sourceId)}
            layout="row"
            title={<Link to={'/session/agenda?event=' + event.id}>{event.title}</Link>}
          />
        ))}
      </section>
    </>
  );
}
