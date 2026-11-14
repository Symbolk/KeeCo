import { authSubjectId } from '@keeco/shared/auth/subject';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AgendaCapabilities,
  type AgendaProvider,
  type RunningAgentsSnapshot,
  type AgendaSnapshot,
  type MeetingCatalog
} from '@keeco/contracts';
import { Button, Drawer, Timeline } from '@keeco/components/basic';
import { apiGet, ApiError } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { Plus, ChevronRight } from 'lucide-react';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import { HomeRunningAgents, HomeRunningAgentScope } from './HomeRunningAgents';
import { useSessionAttention } from './useSessionAttention';
import { useHomeRefresh } from './useHomeRefresh';
import { HomeAttentionCard } from './HomeAttentionCard';
import { HomeTodos, useHomeTodos } from '@keeco/plugins/builtin/personal-todos/client/HomeTodos';
import {
  HomeCalendar,
  eventOnDate,
  dateKey,
  validHomeDate,
  weekDates,
  weekStart
} from './HomeCalendar';
import {
  MeetingAgendaCard,
  AgendaSourceStatus,
  MeetingAgendaConnection,
  MeetingAgendaInvitation
} from '@keeco/plugins/builtin/meeting-agenda/client';
import { groupAgendaOccurrences } from '@keeco/plugins/builtin/meeting-agenda/occurrences';

export function HomeOverview({
  composer,
  compact = false,
  active = true
}: {
  composer?: ReactNode;
  compact?: boolean;
  active?: boolean;
}) {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const identity = `${authSubjectId(user)}:${user?.tenantId}:${user?.id}`;
  const [mode] = useHomeDisplayMode(authSubjectId(user));
  const [params] = useSearchParams();
  const todoPage = params.get('homeView') === 'todos';
  return (
    <section
      className={`workspace-home home-display-${mode}${compact ? ' workspace-home-compact' : ''}`}
      aria-label={interfaceCopy('首页')}
    >
      <div className="workspace-home-content">
        <div className={todoPage ? 'keeco-todo-page-container' : 'home-dashboard-grid'}>
          <HomeDashboard
            key={identity}
            identity={identity}
            enabled={status === 'authenticated' && active}
          />
        </div>
        {composer && (
          <div className="workspace-home-composer" hidden={todoPage}>
            {composer}
          </div>
        )}
      </div>
    </section>
  );
}
function HomeDashboard({ identity, enabled }: { identity: string; enabled: boolean }) {
  useInterfaceLanguage();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const connectionTrigger = useRef<HTMLButtonElement>(null);
  const recordsTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const todosTrigger = useRef<HTMLButtonElement>(null);
  const invitationTrigger = useRef<HTMLButtonElement>(null);
  const [params, setParams] = useSearchParams();
  const todosOpen = params.get('homeView') === 'todos';
  const setTodosOpen = (open: boolean) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (open) next.set('homeView', 'todos');
        else {
          next.delete('homeView');
          next.delete('todoId');
        }
        return next;
      },
      { replace: !open }
    );
  const [now, setNow] = useState(() => new Date());
  const prefix = ['home-dashboard', identity];
  useHomeRefresh(identity, enabled);
  const agenda = useQuery({
    queryKey: [...prefix, 'agenda'],
    queryFn: ({ signal }) => apiGet<AgendaSnapshot>('/api/v1/meeting-agenda', { signal }),
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000
  });
  const agendaCapability = useQuery({
    queryKey: [...prefix, 'agenda-capability'],
    queryFn: ({ signal }) =>
      apiGet<AgendaCapabilities>('/api/v1/meeting-agenda/capability', { signal }),
    enabled: enabled && !!agenda.data?.events.length,
    retry: false,
    staleTime: 30_000
  });
  const pending = useSessionAttention(identity, enabled);
  const running = useQuery({
    queryKey: [...prefix, 'running'],
    queryFn: ({ signal }) => apiGet<RunningAgentsSnapshot>('/api/v1/running-agents', { signal }),
    enabled,
    retry: false,
    staleTime: 4_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const manual = useHomeTodos(identity, enabled);
  useEffect(() => {
    const tick = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') setNow(new Date());
    }, 60_000);
    return () => {
      clearInterval(tick);
    };
  }, [identity, client]);
  const today = dateKey(now);
  const selectedDate = validHomeDate(params.get('homeDay'));
  const start = validHomeDate(params.get('homeStart')) ?? weekStart(selectedDate ?? today);
  const days = weekDates(start);
  const change = (values: Record<string, string | undefined>) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(values)) {
          if (value === undefined) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true }
    );
  const groups = agenda.data ? groupAgendaOccurrences(agenda.data.events, agenda.data.sources) : [];
  const eligible = groups.filter(
    ({ event }) =>
      event.status === 'scheduled' &&
      !event.calendarMissing &&
      agenda.data?.sources.some((source) => source.id === event.sourceId && source.enabled)
  );
  const tomorrowDate = new Date(`${today}T12:00:00`);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = dateKey(tomorrowDate);
  const weekIncludesToday = days.some((day) => dateKey(day) === today);
  const showWeek = params.get('homeSpan') === 'week' && !selectedDate;
  const focusDays = selectedDate
    ? [selectedDate]
    : showWeek || !weekIncludesToday
      ? days.map((day) => dateKey(day))
      : [today, tomorrow];
  const inRange = eligible.filter(
    ({ event }) =>
      (!event.startsAt && !event.calendarDates) || focusDays.some((day) => eventOnDate(event, day))
  );
  const visibleEvents = inRange;
  const dated = focusDays
    .map((day) => ({
      day,
      groups: visibleEvents
        .filter((group) => {
          const matching = focusDays.filter((candidate) => eventOnDate(group.event, candidate));
          return matching.length > 0 && day === matching[0];
        })
        .sort((a, b) => (a.event.startsAt ?? '').localeCompare(b.event.startsAt ?? ''))
    }))
    .filter((group) => group.groups.length);
  const undatedEvents = visibleEvents.filter(
    ({ event }) => !event.startsAt && !event.calendarDates
  );
  const meetingSessionIds = [
    ...new Set(
      visibleEvents.flatMap(({ event }) =>
        event.meetingBinding?.state === 'ready' ? [event.meetingBinding.sessionId] : []
      )
    )
  ].sort();
  const meetingRecords = useQuery({
    queryKey: [...prefix, 'meeting-records', meetingSessionIds.join(',')],
    queryFn: ({ signal }) => apiGet<MeetingCatalog>('/api/v1/meetings', { signal }),
    enabled: enabled && meetingSessionIds.length > 0,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const organizedSessions = new Set(
    (meetingRecords.data?.items ?? [])
      .filter((item) => item.status === '已整理')
      .map((item) => item.sessionId)
  );
  const accessDenied =
    !enabled ||
    (pending.error instanceof ApiError && [401, 403, 404].includes(pending.error.status));
  const pendingRows = accessDenied ? [] : (pending.data?.pages.flatMap((page) => page.todos) ?? []);
  const todos =
    manual.data?.pages
      .flatMap((page) => page.todos)
      .filter((todo) => !todo.completed && todo.details?.status !== 'cancelled') ?? [];
  const activeAgents = running.data?.agents ?? [];
  const incomplete = pending.data?.pages.some((page) => page.failed);
  const partialTodos = manual.hasNextPage || pending.hasNextPage || incomplete;
  const todoCount =
    todos.filter((todo) => !todo.completed && todo.details?.status !== 'cancelled').length +
    pendingRows.length;
  const todosLoaded = manual.data && pending.data;
  const refreshAttention = async () => {
    await Promise.all(
      ['pending', 'agenda', 'running'].map((source) =>
        client.invalidateQueries({ queryKey: [...prefix, source] })
      )
    );
  };
  const refreshCalendar = async () => {
    await client.invalidateQueries({ queryKey: [...prefix, 'agenda'] });
  };
  const taskCount = activeAgents.reduce((total, agent) => total + agent.taskCount, 0);
  const sources = agenda.data?.sources.filter((source) => source.enabled) ?? [];
  const sourceIssues = sources.filter(
    (source) =>
      source.connection === 'error' || source.connection === 'disconnected' || source.syncError
  );
  const hasAgenda = sources.length > 0 || eligible.length > 0;
  const closeAdding = () => {
    setAdding(false);
    requestAnimationFrame(() => createTrigger.current?.focus());
  };
  const closeInvitation = () => {
    setInviting(false);
    requestAnimationFrame(() => invitationTrigger.current?.focus());
  };
  const error = (
    query: { isError: boolean; isFetching: boolean; refetch: () => unknown },
    text: string
  ) =>
    query.isError && (
      <p className="home-section-status" role="alert">
        {interfaceCopy(text)}
        <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
          {interfaceCopy('重试')}
        </Button>
      </p>
    );
  const eventCard = ({ event, members }: (typeof groups)[number]) => {
    const sessionId =
      event.meetingBinding?.state === 'ready' ? event.meetingBinding.sessionId : undefined;
    return (
      <MeetingAgendaCard
        event={event}
        layout="timeline"
        source={agenda.data?.sources.find((source) => source.id === event.sourceId)}
        providers={members
          .map(
            (member) =>
              agenda.data?.sources.find((source) => source.id === member.sourceId)?.provider
          )
          .filter((provider): provider is AgendaProvider => !!provider)}
        nativeLaunch={agendaCapability.data?.nativeLaunch}
        meetingSession={agendaCapability.data?.meetingSession}
        busy={agendaCapability.isPending}
        title={
          <Link to={`/session/agenda?event=${encodeURIComponent(event.id)}`}>{event.title}</Link>
        }
      >
        {sessionId && organizedSessions.has(sessionId) && (
          <Link to={`/session/${encodeURIComponent(sessionId)}?meeting=1`}>
            {interfaceCopy('会议纪要')}
          </Link>
        )}
        {sessionId && (
          <Link to={`/session/${encodeURIComponent(sessionId)}`}>{interfaceCopy('会议会话')}</Link>
        )}
      </MeetingAgendaCard>
    );
  };
  const timeline = (items: typeof groups) => (
    <Timeline
      className="home-agenda-timeline"
      variant="filled"
      items={items.map((item) => {
        const ended = !!item.event.endsAt && Date.parse(item.event.endsAt) <= now.getTime();
        return {
          key: item.event.id,
          className: ended ? 'is-ended' : undefined,
          color: ended ? 'gray' : 'blue',
          content: eventCard(item)
        };
      })}
    />
  );
  const singleDay = focusDays.length === 1 ? focusDays[0] : undefined;
  const singleDate = singleDay ? new Date(`${singleDay}T12:00:00`) : undefined;
  const scheduleTitle =
    showWeek || !weekIncludesToday
      ? interfaceCopy('接下来')
      : !singleDate || singleDay === today
        ? interfaceCopy('今天的安排')
        : `${singleDate.toLocaleDateString(interfaceLocale(), { month: 'long', day: 'numeric' })} ${singleDate.toLocaleDateString(interfaceLocale(), { weekday: 'long' })}`;
  const schedule = (
    <div className="home-main-column">
      <div className="workspace-home-scroll">
        <section className="home-planner" aria-labelledby="home-schedule-heading">
          <header className="home-section-header home-calendar-header">
            <h2 id="home-schedule-heading">{scheduleTitle}</h2>
            <div className="home-section-actions">
              {hasAgenda && (
                <Link className="home-calendar-manage" to="/session/agenda">
                  {interfaceCopy('全部日程')}
                </Link>
              )}
              <Button
                ref={invitationTrigger}
                disabled={
                  !enabled || agendaCapability.data?.textParsing === false || agenda.isError
                }
                onClick={() => setInviting(true)}
              >
                {interfaceCopy('文本生成日程')}
              </Button>
            </div>
          </header>
          {hasAgenda && (
            <HomeCalendar
              events={eligible.map((group) => group.event)}
              start={start}
              today={today}
              selected={selectedDate}
              onSelect={(day) => change({ homeDay: day, homeSpan: undefined })}
              onStart={(day) => change({ homeStart: day, homeDay: undefined, homeSpan: undefined })}
            />
          )}
          {agenda.error instanceof ApiError && agenda.error.status === 409 ? (
            <p className="home-section-status">
              <Link to="/market/plugins?plugin=%40keeco%2Fbundle-agenda">查看日程状态</Link>
            </p>
          ) : (
            error(agenda, '日程读取失败')
          )}
          {!!sourceIssues.length && (
            <div className="home-source-issues" role="alert">
              {sourceIssues.map((source) => (
                <div key={source.id}>
                  <strong>{source.label}</strong>
                  <AgendaSourceStatus source={source} />
                </div>
              ))}
              <Link to="/session/agenda?tab=sources">{interfaceCopy('处理日历来源')}</Link>
            </div>
          )}
          {agenda.isPending && enabled && (
            <p role="status" className="home-section-status">
              {interfaceCopy('正在读取日程…')}
            </p>
          )}
          {!enabled && <p className="home-section-status">{interfaceCopy('登录后查看日程')}</p>}
          {dated.map((group) => (
            <section className="home-day-group" aria-label={group.day} key={group.day}>
              {focusDays.length > 1 && (
                <p className="home-day-heading">
                  {group.day === today
                    ? interfaceCopy('今天')
                    : group.day === tomorrow
                      ? interfaceCopy('明天')
                      : new Date(group.day + 'T12:00:00').toLocaleDateString(interfaceLocale(), {
                          month: 'long',
                          day: 'numeric'
                        })}
                  <span>
                    {new Date(group.day + 'T12:00:00').toLocaleDateString(interfaceLocale(), {
                      weekday: 'long'
                    })}
                  </span>
                </p>
              )}
              {timeline(group.groups)}
            </section>
          ))}
          {!!undatedEvents.length && (
            <section className="home-day-group" aria-label={interfaceCopy('待安排')}>
              <p className="home-day-heading">{interfaceCopy('待安排')}</p>
              {timeline(undatedEvents)}
            </section>
          )}
          {agenda.data && !agenda.isError && !sourceIssues.length && !visibleEvents.length && (
            <div className="home-empty home-agenda-empty">
              <p>
                {interfaceCopy(
                  !hasAgenda
                    ? '暂无日程'
                    : focusDays.length === 1
                      ? '当天没有日程'
                      : focusDays.length > 2
                        ? '这7天没有日程'
                        : '这两天没有日程'
                )}
              </p>
              {!hasAgenda && (
                <Button ref={connectionTrigger} onClick={() => setConnecting(true)}>
                  {interfaceCopy('添加飞书日历')}
                </Button>
              )}
              {hasAgenda && focusDays.length < 7 && (
                <Button onClick={() => change({ homeDay: undefined, homeSpan: 'week' })}>
                  {interfaceCopy('查看这7天')}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
  const attention = (
    <section className="home-attention" aria-labelledby="home-attention-heading">
      <header className="home-section-header home-attention-header">
        <h2 id="home-attention-heading">
          {interfaceCopy('等你处理')}{' '}
          <span className="home-attention-count">
            {todosLoaded && !manual.isError && !pending.isError && !partialTodos ? todoCount : '—'}
          </span>
        </h2>
        <div className="home-section-actions">
          <Button ref={todosTrigger} onClick={() => setTodosOpen(true)} disabled={!enabled}>
            {interfaceCopy('全部待办')}
          </Button>
          <Button
            ref={createTrigger}
            color="primary"
            disabled={!enabled}
            icon={<Plus size={16} aria-hidden />}
            onClick={() => setAdding(true)}
          >
            {interfaceCopy('新增待办')}
          </Button>
        </div>
      </header>
      <div className="home-attention-scroll">
        <HomeTodos
          identity={identity}
          enabled={enabled}
          adding={adding}
          onClose={closeAdding}
          showCompleted={false}
        />
        {pending.isPending && enabled && (
          <p className="home-section-status" role="status">
            {interfaceCopy('正在读取待处理事项…')}
          </p>
        )}
        {error(pending, '待处理事项加载失败')}
        {!accessDenied && incomplete && !pending.isError && (
          <p role="alert" className="home-section-status">
            {interfaceCopy('部分待处理事项未能加载')}
            <Button disabled={pending.isFetching} onClick={() => void pending.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          </p>
        )}
        {!!pendingRows.length && (
          <ul className="home-list home-pending-list">
            {pendingRows.map((todo, index) => (
              <li
                className={index === 0 ? 'home-attention-featured' : undefined}
                key={todo.sessionId + ':' + todo.itemId}
              >
                <HomeAttentionCard todo={todo} onChanged={refreshAttention} />
              </li>
            ))}
          </ul>
        )}
        {pending.hasNextPage && (
          <Button disabled={pending.isFetching} onClick={() => void pending.fetchNextPage()}>
            {interfaceCopy('加载更多')}
          </Button>
        )}
        {todosLoaded &&
          !manual.isError &&
          !pending.isError &&
          !todos.length &&
          !pendingRows.length &&
          !partialTodos &&
          !adding && (
            <div className="home-empty home-attention-empty">
              <p>{interfaceCopy('暂时没有需要你处理的事项')}</p>
            </div>
          )}
      </div>
      {(!!activeAgents.length || running.isError) && (
        <section className="home-running-preview" aria-label={interfaceCopy('运行任务')}>
          <div className="home-execution-status">
            {error(running, '执行状态读取失败')}
            {!running.isError && (
              <span>{interfaceCopy('{{count}} 项任务正在运行', { count: taskCount })}</span>
            )}
            <Button
              ref={recordsTrigger}
              color="primary"
              onClick={() => setRecordsOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={recordsOpen}
            >
              {interfaceCopy('查看任务')}
              <ChevronRight size={15} aria-hidden />
            </Button>
          </div>
          {!!activeAgents.length && (
            <HomeRunningAgents agents={activeAgents} inline maxSessions={3} />
          )}
        </section>
      )}
    </section>
  );
  if (todosOpen)
    return (
      <section
        className="keeco-todo-page"
        aria-label="全部待办"
        onKeyDown={(event) => {
          if (
            event.key === 'Escape' &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing &&
            event.target instanceof Element &&
            event.currentTarget.contains(event.target) &&
            !event.target.closest('[aria-haspopup], [aria-expanded="true"], input, textarea')
          ) {
            event.stopPropagation();
            setTodosOpen(false);
            requestAnimationFrame(() => todosTrigger.current?.focus());
          }
        }}
      >
        <HomeTodos
          identity={identity}
          enabled={enabled}
          adding={false}
          onClose={() => {}}
          onBack={() => {
            setTodosOpen(false);
            requestAnimationFrame(() => todosTrigger.current?.focus());
          }}
        />
        {error(pending, '待处理事项加载失败')}
        {!!pendingRows.length && (
          <ul className="home-list home-pending-list">
            {pendingRows.map((todo) => (
              <li key={todo.sessionId + ':' + todo.itemId}>
                <HomeAttentionCard todo={todo} onChanged={refreshAttention} />
              </li>
            ))}
          </ul>
        )}
        {!accessDenied && incomplete && !pending.isError && (
          <p role="alert" className="home-section-status">
            {interfaceCopy('部分待处理事项未能加载')}
            <Button disabled={pending.isFetching} onClick={() => void pending.refetch()}>
              {interfaceCopy('重试')}
            </Button>
          </p>
        )}

        {pending.hasNextPage && (
          <Button disabled={pending.isFetching} onClick={() => void pending.fetchNextPage()}>
            {interfaceCopy('加载更多')}
          </Button>
        )}
        {manual.isSuccess &&
          pending.isSuccess &&
          !partialTodos &&
          !pendingRows.length &&
          !manual.data.pages.some((page) => page.todos.length) && (
            <p>{interfaceCopy('暂无待办')}</p>
          )}
      </section>
    );
  return (
    <>
      <header className="home-focus-bar">
        <time dateTime={today}>
          {interfaceCopy('今日')}{' '}
          {now.toLocaleDateString(interfaceLocale(), {
            month: 'long',
            day: 'numeric',
            weekday: 'long'
          })}
        </time>
      </header>
      {attention}
      {schedule}
      <Drawer
        title={interfaceCopy('运行中')}
        open={recordsOpen}
        overlaySize="standard"
        onClose={() => setRecordsOpen(false)}
        afterOpenChange={(open) => {
          if (!open) recordsTrigger.current?.focus();
        }}
      >
        <HomeRunningAgentScope originalApps={running.data?.originalApps ?? []} />
        {error(running, '执行状态读取失败')}
        {!running.isError && <HomeRunningAgents agents={activeAgents} inline />}
      </Drawer>

      {connecting && (
        <MeetingAgendaConnection
          open
          onClose={() => {
            setConnecting(false);
            requestAnimationFrame(() => connectionTrigger.current?.focus());
          }}
          onConnected={refreshCalendar}
        />
      )}
      {inviting && (
        <MeetingAgendaInvitation
          open
          onClose={closeInvitation}
          onSaved={() => {
            closeInvitation();
            void client.invalidateQueries({ queryKey: prefix });
          }}
        />
      )}
    </>
  );
}
