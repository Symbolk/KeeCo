import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api';
import type { AgendaSnapshot, PersonalTodoPage, RunningAgentsSnapshot } from '@keeco/contracts';
import { loadHomeTodos, upcomingHomeAgenda } from '../desktop/homeDashboardData';

export function runningSessionIds(snapshot: RunningAgentsSnapshot | undefined): string[] {
  return [
    ...new Set(
      snapshot?.agents
        .filter((agent) => agent.scope === 'keeco')
        .flatMap((agent) => agent.sessions)
        .filter((session) => session.sessionId && session.taskCount > 0)
        .map((session) => session.sessionId!) ?? []
    )
  ];
}

export function nearbyAgenda(snapshot: AgendaSnapshot | undefined, now: number) {
  return (
    snapshot &&
    upcomingHomeAgenda(snapshot, new Date(now)).find((event) => {
      if (event.calendarDates || !event.startsAt) return false;
      const remaining = Date.parse(event.startsAt) - now;
      return remaining >= 0 && remaining <= 30 * 60_000;
    })
  );
}

/** Authorized observations only: no session creation, model calls, or background mutations. */
export function useCompanionSignals(actor: string, enabled: boolean) {
  const [now, setNow] = useState(Date.now);
  const [notice, setNotice] = useState({ actor, until: 0 });
  const observed = useRef<{ actor: string; manual?: Set<string>; pending?: Set<string> }>({
    actor
  });
  const defaults = { enabled, retry: false as const, refetchIntervalInBackground: true };
  const running = useQuery({
    ...defaults,
    queryKey: ['companion-signals', actor, 'running'],
    queryFn: ({ signal }) => apiGet<RunningAgentsSnapshot>('/api/v1/running-agents', { signal }),
    refetchInterval: 10_000
  });
  const agenda = useQuery({
    ...defaults,
    queryKey: ['companion-signals', actor, 'agenda'],
    queryFn: ({ signal }) => apiGet<AgendaSnapshot>('/api/v1/meeting-agenda', { signal }),
    refetchInterval: 30_000
  });
  const manual = useQuery({
    ...defaults,
    queryKey: ['companion-signals', actor, 'manual'],
    queryFn: ({ signal }) => apiGet<PersonalTodoPage>('/api/v1/personal-todos', { signal }),
    refetchInterval: 30_000
  });
  const pending = useQuery({
    ...defaults,
    queryKey: ['companion-signals', actor, 'pending'],
    queryFn: ({ signal }) => loadHomeTodos(undefined, signal),
    refetchInterval: 30_000
  });
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    if (observed.current.actor !== actor) observed.current = { actor };
    let added = false;
    const observe = (source: 'manual' | 'pending', ids: string[]) => {
      const before = observed.current[source];
      // First successful read establishes a baseline; existing todos aren't new notifications.
      if (before) added ||= ids.some((id) => !before.has(id));
      observed.current[source] = new Set([...(before ?? []), ...ids]);
    };
    if (manual.isSuccess)
      observe(
        'manual',
        manual.data.todos.map((todo) => todo.id)
      );
    if (pending.isSuccess)
      observe(
        'pending',
        pending.data.todos.map((todo) => `${todo.sessionId}:${todo.itemId}`)
      );
    if (added) setNotice({ actor, until: Date.now() + 8_000 });
  }, [actor, enabled, manual.data, manual.isSuccess, pending.data, pending.isSuccess]);
  const runningIds = enabled && running.isSuccess ? runningSessionIds(running.data) : [];
  const next = enabled && agenda.isSuccess ? nearbyAgenda(agenda.data, now) : undefined;
  const todoCount = enabled
    ? (manual.isSuccess ? manual.data.todos.filter((todo) => !todo.completed).length : 0) +
      (pending.isSuccess ? pending.data.todos.length : 0)
    : 0;
  return {
    observedAt: running.isSuccess ? running.dataUpdatedAt : 0,
    runningIds,
    next,
    todoCount,
    newTodo: enabled && notice.actor === actor && notice.until > now && todoCount > 0,
    partialTodos: !!(
      manual.data?.nextCursor ||
      pending.data?.nextCursor ||
      pending.data?.failed ||
      pending.data?.truncated
    ),
    unavailable:
      enabled &&
      ([running, agenda, manual, pending].some((query) => query.isError) || !!pending.data?.failed),
    retry: () =>
      Promise.all([running.refetch(), agenda.refetch(), manual.refetch(), pending.refetch()])
  };
}
