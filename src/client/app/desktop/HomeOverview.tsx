import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AgendaCapabilities,
  type AgendaProvider,
  type RunningAgentsSnapshot,
  type AgendaSnapshot
} from '@keeco/contracts';
import { Button, Checkbox, Dropdown, Drawer } from '@keeco/components/basic';
import { apiGet, apiCommand, ApiError } from '@keeco/shared/api';
import { useAuth } from '@keeco/shared/auth';
import {
  Plus,
  ChevronDown,
  ChevronRight,
  CalendarDays,
  CheckCircle2,
  LoaderCircle,
  CircleAlert
} from 'lucide-react';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import { useHomeDisplayMode } from '../../shared/systemAppearance/homeDisplayMode';
import { HomeRunningAgents, HomeRunningAgentScope } from './HomeRunningAgents';
import { type HomeProcessingSnapshot } from './homeDashboardData';
import { useSessionAttention } from './useSessionAttention';
import { useHomeRefresh } from './useHomeRefresh';
import { HomeAttentionCard } from './HomeAttentionCard';
import { HomeProcessingRecords } from './HomeProcessingRecords';
import { HomeTodos, useHomeTodos } from './HomeTodos';
import { HomeCalendar, eventOnDate, dateKey, weekDates, weekStart } from './HomeCalendar';
import {
  MeetingAgendaCard,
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
  const identity = `${user?.accountId}:${user?.tenantId}:${user?.id}`;
  const [mode] = useHomeDisplayMode(user?.accountId);
  return (
    <section
      className={`workspace-home home-display-${mode}${compact ? ' workspace-home-compact' : ''}`}
      aria-label={interfaceCopy('首页')}
    >
      <div className="workspace-home-content">
        <div className="home-dashboard-grid">
          <HomeDashboard
            key={identity}
            identity={identity}
            enabled={status === 'authenticated' && active}
            compact={compact}
          />
        </div>
        {composer && <div className="workspace-home-composer">{composer}</div>}
      </div>
    </section>
  );
}
function HomeDashboard({
  identity,
  enabled,
  compact
}: {
  identity: string;
  enabled: boolean;
  compact: boolean;
}) {
  useInterfaceLanguage();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [processing, setProcessing] = useState<HomeProcessingSnapshot>();
  const [connecting, setConnecting] = useState(false);
  const connectionTrigger = useRef<HTMLButtonElement>(null);
  const [syncing, setSyncing] = useState<string>();
  const [syncError, setSyncError] = useState('');
  const recordsTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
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
  const pending = useSessionAttention(identity, enabled, setProcessing);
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
  const start = validDate(params.get('homeStart')) ?? weekStart(today);
  const days = weekDates(start);
  const selectedDate = validDate(params.get('homeDay'));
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
  const incomplete = pending.data?.pages.some((page) => page.failed);
  const partialTodos = manual.hasNextPage || pending.hasNextPage || incomplete;
  const todoCount = todos.filter((todo) => !todo.completed).length + pendingRows.length;
  const todosLoaded = manual.data && pending.data;
  const scans =
    pending.data?.pages.flatMap((page) => (page.processing ? [page.processing] : [])) ?? [];
  const accessDenied =
    !enabled ||
    (pending.error instanceof ApiError && [401, 403, 404].includes(pending.error.status));
  if (processing && !accessDenied) {
    const index = scans.findIndex((scan) => scan.pageKey === processing.pageKey);
    if (index >= 0) scans[index] = processing;
    else scans.push(processing);
  }
  const scanRecords = [
    ...new Map(
      scans.flatMap((scan) => scan.records).map((record) => [record.sessionId, record])
    ).values()
  ];
  const scanDone = scanRecords.filter((record) =>
    ['completed', 'failed'].includes(record.status)
  ).length;
  const scanActive =
    scanDone < scanRecords.length || (pending.hasNextPage && !pending.isFetchNextPageError);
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
  const sync = async (sourceId: string) => {
    if (syncing) return;
    setSyncing(sourceId);
    setSyncError('');
    try {
      await apiCommand('/api/v1/meeting-agenda', { action: 'sync-calendar', sourceId });
    } catch (cause) {
      setSyncError(cause instanceof Error ? cause.message : interfaceCopy('日历同步失败'));
    } finally {
      await refreshCalendar();
      setSyncing(undefined);
    }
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
  const schedule = (
    <div className="home-main-column">
      <div className="workspace-home-scroll">
        <header className="home-date-header">
          <time dateTime={today}>
            {now.toLocaleDateString(interfaceLocale(), {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
              weekday: 'long'
            })}
          </time>
        </header>
        {hasAgenda && (
          <HomeCalendar
            events={eligible.map((group) => group.event)}
            start={start}
            today={today}
            selected={selectedDate}
            onSelect={(day) => change({ homeDay: day })}
            onStart={(day) => change({ homeStart: day, homeDay: undefined })}
          />
        )}
        <section className="home-planner" aria-labelledby="home-upcoming-heading">
          <header className="home-section-header">
            <h2 id="home-upcoming-heading">{interfaceCopy('接下来')}</h2>
            {hasAgenda && (
              <Link className="home-calendar-manage" to="/session/agenda">
                {interfaceCopy('全部日程与来源')}
              </Link>
            )}
          </header>
          {sourceIssues.map((source) => (
            <div key={source.id} className="home-calendar-warning" role="status">
              <CircleAlert size={16} aria-hidden />
              <div>
                <span>
                  {source.label} · {source.syncError || interfaceCopy('日历未连接')}
                </span>
                {source.lastSyncedAt && (
                  <small>
                    {interfaceCopy('最后同步')}：
                    {new Date(source.lastSyncedAt).toLocaleString(interfaceLocale())}
                  </small>
                )}
              </div>
              {source.provider === 'feishu' ? (
                <Button disabled={!!syncing} onClick={() => setConnecting(true)}>
                  {interfaceCopy('重新连接')}
                </Button>
              ) : (
                <Link to="/session/agenda">{interfaceCopy('重新连接')}</Link>
              )}
              {source.providerCalendar && (
                <Button disabled={!!syncing} onClick={() => void sync(source.id)}>
                  {interfaceCopy(syncing === source.id ? '正在同步…' : '重试同步')}
                </Button>
              )}
            </div>
          ))}
          {syncError && (
            <p role="alert" className="home-section-status">
              {syncError}
            </p>
          )}
          {error(agenda, '日程读取失败')}
          {agenda.isPending && enabled && (
            <p role="status" className="home-section-status">
              {interfaceCopy('正在读取日程…')}
            </p>
          )}
          {!enabled && <p className="home-section-status">{interfaceCopy('登录后查看日程')}</p>}
          {dated.map((group) => (
            <section className="home-day-group" aria-label={group.day} key={group.day}>
              <p className="home-day-heading">
                {group.day === today
                  ? interfaceCopy('今天')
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
              <ul className="home-planner-rows">{group.groups.map(eventRow)}</ul>
            </section>
          ))}
          {!!undatedEvents.length && (
            <section className="home-day-group" aria-label={interfaceCopy('待安排')}>
              <p className="home-day-heading">{interfaceCopy('待安排')}</p>
              <ul className="home-planner-rows">{undatedEvents.map(eventRow)}</ul>
            </section>
          )}
          {agenda.data && !agenda.isError && !visibleEvents.length && (
            <div className="home-empty home-agenda-empty">
              <CalendarDays size={42} strokeWidth={1.4} aria-hidden />
              <p>
                {interfaceCopy(
                  !hasAgenda ? '尚未连接日历' : selectedDate ? '当天没有日程' : '这7天没有日程'
                )}
              </p>
              {!hasAgenda && (
                <>
                  <Button
                    ref={connectionTrigger}
                    color="primary"
                    onClick={() => setConnecting(true)}
                  >
                    {interfaceCopy('连接日历')}
                  </Button>
                  <span className="home-empty-support">{interfaceCopy('支持飞书日历')}</span>
                </>
              )}
              {hasAgenda && selectedDate && (
                <Button onClick={() => change({ homeDay: undefined })}>
                  {interfaceCopy('查看这7天')}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
      <div className="home-main-footer">
        {(!!scanRecords.length || !!activeAgents.length || running.isError) && (
          <div className="home-execution-status">
            {error(running, '执行状态读取失败')}
            {scanRecords.length > 0 ? (
              <>
                <LoaderCircle
                  size={17}
                  className={scanActive ? 'home-running-spinner' : undefined}
                  aria-hidden
                />
                <span>
                  {interfaceCopy(
                    scanActive
                      ? '正在整理会话'
                      : scanRecords.some((record) => record.status === 'failed')
                        ? '部分会话整理失败'
                        : '会话已整理'
                  )}{' '}
                  ·{' '}
                  {interfaceCopy('已处理 {{done}}/{{total}} 条', {
                    done: scanDone,
                    total: scanRecords.length
                  })}
                </span>
              </>
            ) : (
              !running.isError && (
                <span>{interfaceCopy('{{count}} 项任务正在运行', { count: taskCount })}</span>
              )
            )}
            <Button
              ref={recordsTrigger}
              onClick={() => setRecordsOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={recordsOpen}
            >
              {interfaceCopy('查看进度')}
              <ChevronRight size={15} aria-hidden />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
  const attention = (
    <section className="home-attention" aria-labelledby="home-attention-heading">
      <header className="home-section-header home-attention-header">
        <h2 id="home-attention-heading">
          {interfaceCopy('等你处理')}{' '}
          <span className="home-attention-count">
            {todosLoaded && !manual.isError && !pending.isError ? todoCount : '—'}
          </span>
        </h2>
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'todo', label: interfaceCopy('新增待办') },
              { key: 'agenda', label: interfaceCopy('文本生成日程') }
            ],
            onClick: ({ key }) => {
              if (key === 'todo') setAdding(true);
              else setInviting(true);
            }
          }}
        >
          <Button
            ref={createTrigger}
            className="home-create"
            disabled={!enabled}
            icon={<Plus size={16} aria-hidden />}
          >
            {interfaceCopy('新建')}
            <ChevronDown size={12} aria-hidden />
          </Button>
        </Dropdown>
      </header>
      <div className="home-attention-scroll">
        <HomeTodos
          identity={identity}
          enabled={enabled}
          adding={adding}
          onClose={closeAdding}
          showCompleted={showCompleted}
        />
        {error(pending, '会话待办读取失败')}
        {pending.isPending && enabled && (
          <p className="home-section-status" role="status">
            {interfaceCopy('正在读取会话待办…')}
          </p>
        )}
        {!!pendingRows.length && (
          <ul className="home-list home-pending-list">
            {pendingRows.map((todo) => (
              <li key={todo.sessionId + ':' + todo.itemId}>
                <HomeAttentionCard todo={todo} onChanged={refreshAttention} />
              </li>
            ))}
          </ul>
        )}
        {incomplete && (
          <p role="alert" className="home-section-status">
            {interfaceCopy('部分会话待办读取失败，请重试')}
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
        {todosLoaded &&
          !manual.isError &&
          !pending.isError &&
          !todos.length &&
          !pendingRows.length &&
          !partialTodos &&
          !adding && (
            <div className="home-empty home-attention-empty">
              <CheckCircle2 size={42} strokeWidth={1.4} aria-hidden />
              <p>{interfaceCopy('暂时没有需要你处理的事项')}</p>
            </div>
          )}
      </div>
      <footer className="home-attention-footer">
        <Checkbox
          checked={showCompleted}
          onChange={(event) => change({ homeDone: event.target.checked ? '1' : undefined })}
        >
          {interfaceCopy('显示已完成')}
        </Checkbox>
      </footer>
    </section>
  );
  return (
    <>
      {compact ? attention : schedule}
      {compact ? schedule : attention}
      <Drawer
        title={interfaceCopy('处理记录')}
        open={recordsOpen}
        overlaySize="standard"
        onClose={() => setRecordsOpen(false)}
        afterOpenChange={(open) => {
          if (!open) recordsTrigger.current?.focus();
        }}
      >
        <div className="home-processing-records">
          {!!scanRecords.length && (
            <HomeProcessingRecords snapshots={scans} discovering={scanActive} />
          )}
          {!!scanRecords.some((record) => record.status === 'failed') && (
            <Button disabled={pending.isFetching} onClick={() => void pending.refetch()}>
              {interfaceCopy('重试读取')}
            </Button>
          )}
          {(activeAgents.length > 0 || running.isError) && (
            <>
              <header className="home-section-header">
                <h2>{interfaceCopy('运行中')}</h2>
                <HomeRunningAgentScope originalApps={running.data?.originalApps ?? []} />
              </header>
              {error(running, '执行状态读取失败')}
              {!running.isError && <HomeRunningAgents agents={activeAgents} inline />}
            </>
          )}
        </div>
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
