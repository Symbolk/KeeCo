import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api';
import { Link } from 'react-router-dom';
import type { AgendaSnapshot } from '@keeco/contracts';
import { HomeCalendar, dateKey, eventOnDate, weekStart } from '../desktop/HomeCalendar';
import { MeetingAgendaCard } from '@keeco/plugins/builtin/meeting-agenda/client';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { useAuth } from '@keeco/shared/auth';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { HomeTodos, useHomeTodos } from '../desktop/HomeTodos';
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
    day = params.get('homeDay') ?? today,
    start = params.get('homeStart') ?? weekStart(day);
  const events =
    calendar.data?.events.filter(
      (e) =>
        e.status === 'scheduled' &&
        calendar.data?.sources.some((s) => s.id === e.sourceId && s.enabled)
    ) ?? [];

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
        <header className="keeco-todo-page-heading">
          <h1>全部待办</h1>
          <Button onClick={() => toggle(false)}>返回首页</Button>
        </header>
        <HomeTodos identity={identity} enabled={enabled} adding={false} onClose={() => {}} />
      </section>
    );
  return (
    <>
      <section className="keeco-todo-section" aria-label="待办">
        <header>
          <h3>
            待办{' '}
            {query.isSuccess
              ? query.data.pages
                  .flatMap((p) => p.todos)
                  .filter((t) => !t.completed && t.details?.status !== 'cancelled').length
              : ''}
          </h3>
          <Button onClick={() => toggle(true)}>全部待办</Button>
          <Button color="primary" onClick={() => setAdding(true)}>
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
        {calendar.isPending && <p role="status">正在读取日程…</p>}
        {calendar.isError && (
          <p role="alert">
            日程读取失败<Button onClick={() => void calendar.refetch()}>重试</Button>
          </p>
        )}
        {calendar.isSuccess && !events.some((e) => eventOnDate(e, day)) && <p>暂无日程</p>}
        {events
          .filter((e) => eventOnDate(e, day))
          .map((event) => (
            <MeetingAgendaCard
              key={event.id}
              event={event}
              providers={['keeco']}
              source={calendar.data?.sources.find((s) => s.id === event.sourceId)}
              layout="row"
              title={<Link to={'/session/agenda?event=' + event.id}>{event.title}</Link>}
            />
          ))}
      </section>
    </>
  );
}
