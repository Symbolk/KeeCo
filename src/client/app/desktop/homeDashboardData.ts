import type { AgendaEvent, AgendaSnapshot } from '@keeco/contracts';
import { groupAgendaOccurrences } from '@keeco/plugins/builtin/meeting-agenda/occurrences';
import { pendingApprovals } from '../genui/approvalPresentation';
import { getSessionDetail, getSessionItems, listSessions } from '../session/sessionApi';
import { initialSessionViewState, openQuestions } from '../session/sessionReducer';
import type { SessionDetail, SessionItemView } from '../session/types';

export function upcomingHomeAgenda(snapshot: AgendaSnapshot, now: Date): AgendaEvent[] {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const enabled = new Set(
    snapshot.sources.filter((source) => source.enabled).map((source) => source.id)
  );
  return groupAgendaOccurrences(snapshot.events, snapshot.sources)
    .map(({ event }) => event)
    .filter((event) => {
      if (event.status !== 'scheduled' || event.calendarMissing || !enabled.has(event.sourceId))
        return false;
      if (event.calendarDates) return event.calendarDates.end > today;
      if (!event.startsAt) return true;
      return Date.parse(event.endsAt ?? event.startsAt) >= now.getTime();
    })
    .sort((a, b) =>
      (a.calendarDates?.start ?? a.startsAt ?? '9999').localeCompare(
        b.calendarDates?.start ?? b.startsAt ?? '9999'
      )
    );
}

export interface HomeTodo {
  itemId: string;
  sessionId: string;
  sessionTitle: string;
  kind: 'question' | 'approval';
  title: string;
}

/** The same pending interaction selectors as the session; never infer tasks from prose. */
export function homeTodos(detail: SessionDetail, items: SessionItemView[]): HomeTodo[] {
  if (detail.session.lifecycle !== 'open' || !['owner', 'editor'].includes(detail.role)) return [];
  const state = {
    ...initialSessionViewState,
    session: detail.session,
    items: Object.fromEntries(items.map((item) => [item.itemId, item])),
    itemOrder: items.map((item) => item.itemId)
  };
  const base = { sessionId: detail.session.id, sessionTitle: detail.session.title };
  return [
    ...openQuestions(state)
      .filter(
        (item) =>
          !['answered', 'cancelled', 'canceled', 'expired'].includes(
            String((item.payload as Record<string, unknown> | null)?.status)
          )
      )
      .map((item): HomeTodo => ({
        ...base,
        itemId: item.itemId,
        kind: 'question',
        title:
          typeof (item.payload as Record<string, unknown> | null)?.question === 'string'
            ? String((item.payload as Record<string, unknown>).question)
            : ''
      })),
    ...pendingApprovals(items).map((approval): HomeTodo => ({
      ...base,
      itemId: approval.itemId,
      kind: 'approval',
      title: [approval.action, approval.target].filter(Boolean).join(' · ')
    }))
  ];
}

/** Bounded, explicitly paged reads. No background scan of the user's entire history. */
export async function loadHomeTodos(cursor: string | undefined, signal: AbortSignal) {
  const page = await listSessions({ limit: 10, cursor });
  const sessions = page.sessions.filter((session) => session.lifecycle === 'open');
  const todos: HomeTodo[] = [];
  let failed = 0;
  let truncated = false;
  for (let offset = 0; offset < sessions.length; offset += 3) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(
      sessions.slice(offset, offset + 3).map(async (session) => {
        const [detail, items] = await Promise.all([
          getSessionDetail(session.id, signal),
          getSessionItems(session.id, { limit: 1000, signal })
        ]);
        return { todos: homeTodos(detail, items.items), truncated: items.hasMore === true };
      })
    );
    signal.throwIfAborted();
    for (const result of results) {
      if (result.status === 'rejected') failed++;
      else {
        todos.push(...result.value.todos);
        truncated ||= result.value.truncated;
      }
    }
  }
  return { todos, failed, truncated, nextCursor: page.nextCursor };
}
