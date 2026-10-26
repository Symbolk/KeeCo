import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AgendaCapabilities,
  type AgendaProvider,
  type RunningAgentsSnapshot,
  type AgendaSnapshot
} from '@keeco/contracts';
import { Button, Checkbox, Dropdown, Tabs } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import { Plus, ChevronDown, MessageSquare } from 'lucide-react';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import { HomeRunningAgents, HomeRunningAgentScope } from './HomeRunningAgents';
import { loadHomeTodos } from './homeDashboardData';
import { useHomeRefresh } from './useHomeRefresh';
import { HomeTodos, useHomeTodos } from './HomeTodos';
import { HomeMeetingResearch } from './HomeMeetingResearch';
import { HomeCalendar, eventOnDate, dateKey, weekDates } from './HomeCalendar';
import {
  MeetingAgendaCard,
  MeetingAgendaInvitation
} from '@keeco/plugins/builtin/meeting-agenda/client';
import { groupAgendaOccurrences } from '@keeco/plugins/builtin/meeting-agenda/occurrences';

export function HomeOverview({
  composer,
  compact = false
}: {
  composer?: ReactNode;
  compact?: boolean;
}) {
  useInterfaceLanguage();
  const { user, status } = useAuth();
  const identity = `${user?.accountId}:${user?.tenantId}:${user?.id}`;
  const [mode] = useHomeDisplayMode(user?.accountId);
  return (
    <section
      className={`workspace-home home-display-${mode}${compact ? ' workspace-home-compact' : ''}`}
      aria-label={interfaceCopy('首页')}
    >
      <div className="workspace-home-content">
        <div className="workspace-home-scroll">
          <HomeDashboard key={identity} identity={identity} enabled={status === 'authenticated'} />
        </div>
        {composer && <div className="workspace-home-composer">{composer}</div>}
      </div>
    </section>
  );
}
function HomeDashboard({ identity, enabled }: { identity: string; enabled: boolean }) {
  const language = useInterfaceLanguage();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [params, setParams] = useSearchParams();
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
  const pending = useInfiniteQuery({
    queryKey: [...prefix, 'pending', language],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => loadHomeTodos(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000
  });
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
  const validDate = (value: string | null) =>
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(new Date(`${value}T12:00:00`)) === value
      ? value
      : undefined;
  const start = validDate(params.get('homeStart')) ?? today;
  const days = weekDates(start);
  const selectedDate = validDate(params.get('homeDay'));
  const filter = ['all', 'todos', 'agenda'].includes(params.get('homeTab') ?? '')
    ? params.get('homeTab')!
    : 'all';
  const showCompleted = params.get('homeDone') === '1';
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
      agenda.data?.sources.some((source) => source.id === event.sourceId && source.enabled) &&
      (showCompleted ||
        (event.calendarDates
          ? event.calendarDates.end > today
          : !event.endsAt || Date.parse(event.endsAt) > now.getTime()))
  );
  const inRange = eligible.filter(
    ({ event }) =>
      (!event.startsAt && !event.calendarDates) ||
      days.some((day) => eventOnDate(event, dateKey(day)))
  );
  const visibleEvents = inRange.filter(
    ({ event }) =>
      !selectedDate || (!event.startsAt && !event.calendarDates) || eventOnDate(event, selectedDate)
  );
  const dated = days
    .filter((day) => !selectedDate || dateKey(day) === selectedDate)
    .map((day) => ({
      day: dateKey(day),
      groups: visibleEvents.filter((group) => {
        const matching = days.filter((candidate) => eventOnDate(group.event, dateKey(candidate)));
        return matching.length > 0 && dateKey(day) === (selectedDate ?? dateKey(matching[0]!));
      })
    }))
    .filter((group) => group.groups.length);
  const undatedEvents = visibleEvents.filter(
    ({ event }) => !event.startsAt && !event.calendarDates
  );
  const pendingRows = pending.data?.pages.flatMap((page) => page.todos) ?? [];
  const todos =
    manual.data?.pages
      .flatMap((page) => page.todos)
      .filter((todo) => showCompleted || !todo.completed) ?? [];
  const activeAgents = running.data?.agents ?? [];
  const incomplete = pending.data?.pages.some((page) => page.failed || page.truncated);
  const partialTodos = manual.hasNextPage || pending.hasNextPage || incomplete;
  const showTodos = filter !== 'agenda';
  const showAgenda = filter !== 'todos';
  const todoCount = todos.length + pendingRows.length;
  const loaded = agenda.data && manual.data && pending.data;
  const labels = [
    ['all', '全部', todoCount + visibleEvents.length],
    ['todos', '待办', todoCount],
    ['agenda', '日程', visibleEvents.length]
  ] as const;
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
  const eventRow = ({ event, members }: (typeof groups)[number]) => (
    <li key={event.id}>
      <MeetingAgendaCard
        event={event}
        layout="row"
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
      />
    </li>
  );
  return (
    <>
      <HomeMeetingResearch identity={identity} enabled={enabled} />
      <section className="home-planner" aria-label={interfaceCopy('日程与待办')}>
        <header className="home-dashboard-header">
          <h1>{interfaceCopy('日程与待办')}</h1>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'todo', label: interfaceCopy('新增待办') },
                { key: 'agenda', label: interfaceCopy('文本生成日程') }
              ],
              onClick: ({ key }) => {
                if (key === 'todo') {
                  setAdding(true);
                  change({ homeTab: 'todos' });
                } else setInviting(true);
              }
            }}
          >
            <Button
              className="home-create"
              disabled={!enabled}
              icon={<Plus size={18} aria-hidden />}
            >
              {interfaceCopy('新建')}
              <ChevronDown size={14} aria-hidden />
            </Button>
          </Dropdown>
        </header>
        <HomeCalendar
          events={eligible.map((group) => group.event)}
          start={start}
          today={today}
          selected={selectedDate}
          onSelect={(day) => change({ homeDay: day })}
          onStart={(day) => change({ homeStart: day, homeDay: undefined })}
        />
        <div className="home-planner-filters">
          <Tabs
            activeKey={filter}
            onChange={(key) => change({ homeTab: key })}
            items={labels.map(([key, label, count]) => ({
              key,
              label: (
                <span>
                  {interfaceCopy(label)}
                  {loaded ? ` ${count}${key !== 'agenda' && partialTodos ? '+' : ''}` : ''}
                </span>
              )
            }))}
          />
          <Checkbox
            checked={showCompleted}
            onChange={(event) => change({ homeDone: event.target.checked ? '1' : undefined })}
          >
            {interfaceCopy('显示已完成')}
          </Checkbox>
        </div>
        {error(agenda, '日程读取失败')}
        {agenda.isPending && enabled && (
          <p role="status" className="home-section-status">
            {interfaceCopy('正在读取日程…')}
          </p>
        )}
        {showAgenda &&
          dated.map((group) => (
            <section className="home-day-group" aria-label={group.day} key={group.day}>
              <h2>
                {group.day === today
                  ? interfaceCopy('今天')
                  : new Date(`${group.day}T12:00:00`).toLocaleDateString(interfaceLocale(), {
                      month: 'long',
                      day: 'numeric'
                    })}
                <span>
                  {new Date(`${group.day}T12:00:00`).toLocaleDateString(interfaceLocale(), {
                    weekday: 'long'
                  })}
                </span>
              </h2>
              <ul className="home-planner-rows">{group.groups.map(eventRow)}</ul>
            </section>
          ))}
        <section
          className="home-day-group"
          hidden={
            !(
              (showTodos &&
                (todoCount ||
                  adding ||
                  manual.isError ||
                  manual.isPending ||
                  pending.isError ||
                  pending.isPending ||
                  manual.hasNextPage ||
                  incomplete)) ||
              (showAgenda && undatedEvents.length)
            )
          }
          aria-label={interfaceCopy('待安排')}
        >
          <h2>{interfaceCopy('待安排')}</h2>
          <div hidden={!showTodos}>
            <HomeTodos
              identity={identity}
              enabled={enabled}
              adding={adding}
              onClose={() => setAdding(false)}
              showCompleted={showCompleted}
            />
            {error(pending, '会话待办读取失败')}
            {!!pendingRows.length && (
              <ul className="home-list home-pending-list">
                {pendingRows.map((todo) => (
                  <li key={`${todo.sessionId}:${todo.itemId}`}>
                    <Link
                      className="home-pending-row"
                      to={`/session/${encodeURIComponent(todo.sessionId)}?highlightItem=${encodeURIComponent(todo.itemId)}`}
                    >
                      <MessageSquare size={18} aria-hidden />
                      <span className="home-pending-content">
                        <strong>{todo.title || interfaceCopy('等待答复')}</strong>
                        <span>{todo.sessionTitle}</span>
                      </span>
                      <span className="home-pending-state">
                        {interfaceCopy(todo.kind === 'approval' ? '待授权' : '待答复')}
                      </span>
                      <span className="home-pending-action">{interfaceCopy('继续处理')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {incomplete && (
              <p role="alert" className="home-section-status">
                {interfaceCopy('部分会话记录未读取完整')}
                <Button disabled={pending.isFetching} onClick={() => void pending.refetch()}>
                  {interfaceCopy('重试')}
                </Button>
              </p>
            )}
          </div>
          {showAgenda && !!undatedEvents.length && (
            <ul className="home-planner-rows">{undatedEvents.map(eventRow)}</ul>
          )}
        </section>
        {loaded &&
          !agenda.isError &&
          !manual.isError &&
          !pending.isError &&
          !(showAgenda && visibleEvents.length) &&
          !(showTodos && todoCount) &&
          !(showTodos && partialTodos) &&
          !adding && (
            <p className="home-planner-empty">
              {interfaceCopy(
                filter === 'todos' ? '暂无待办' : selectedDate ? '当天没有日程' : '这7天没有日程'
              )}
            </p>
          )}
        <footer className="home-planner-footer">
          <Link to="/session/agenda">{interfaceCopy('全部日程与来源')}</Link>
          {showTodos && pending.hasNextPage && (
            <Button disabled={pending.isFetching} onClick={() => void pending.fetchNextPage()}>
              {interfaceCopy('读取更早会话的待办')}
            </Button>
          )}
          {agenda.data?.sources.some(
            (source) => source.enabled && ['error', 'disconnected'].includes(source.connection)
          ) && <span role="status">{interfaceCopy('部分日程来源未同步')}</span>}
        </footer>
      </section>
      {(!!activeAgents.length || running.isError) && (
        <section
          className="home-section home-running-section"
          aria-labelledby="home-agents-heading"
        >
          <header className="home-section-header">
            <h2 id="home-agents-heading">{interfaceCopy('执行中的智能体')}</h2>
            <HomeRunningAgentScope originalApps={running.data?.originalApps ?? []} />
          </header>
          {error(running, '执行状态读取失败')}
          {!running.isError && <HomeRunningAgents agents={activeAgents} />}
        </section>
      )}
      {inviting && (
        <MeetingAgendaInvitation
          open
          onClose={() => setInviting(false)}
          onSaved={() => {
            setInviting(false);
            void client.invalidateQueries({ queryKey: prefix });
          }}
        />
      )}
    </>
  );
}
