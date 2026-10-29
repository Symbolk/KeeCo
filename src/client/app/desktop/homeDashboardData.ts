import type { AgendaEvent, AgendaSnapshot, HumanDecisionView } from '@keeco/contracts';
import { groupAgendaOccurrences } from '@keeco/plugins/builtin/meeting-agenda/occurrences';
import { pendingApprovals, type ApprovalRequest } from '../genui/approvalPresentation';
import { getSessionDetail, getSessionItems, listSessions } from '../session/sessionApi';
import { initialSessionViewState, openQuestions } from '../session/sessionReducer';
import { apiGet } from '@keeco/shared/api';
import { record, decodeCallValue } from '../session/callPresentation';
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
  kind: 'question' | 'approval' | 'failure' | 'schedule';
  title: string;
  description?: string;
  sourceQuote?: string;
  approval?: ApprovalRequest;
  approvalInput?: string;
  question?: SessionItemView;
  questions?: SessionItemView[];
  decision?: HumanDecisionView;
  schedule?: { startsAt: string; endsAt: string; destination: string };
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
  const questions = openQuestions(state).filter(
    (item) =>
      !['answered', 'cancelled', 'canceled', 'expired'].includes(
        String(record(item.payload)?.status)
      )
  );
  return [
    ...questions.map((item): HomeTodo => ({
      ...base,
      itemId: item.itemId,
      kind: 'question',
      question: item,
      questions: questions.filter((candidate) => {
        const active = record(item.payload);
        const other = record(candidate.payload);
        return (
          candidate.itemId === item.itemId ||
          (!!active?.askedByRun &&
            other?.askedByRun === active.askedByRun &&
            other?.sourceInputSeq === active.sourceInputSeq &&
            (other?.responseMode ?? 'continue') === (active.responseMode ?? 'continue'))
        );
      }),
      sourceQuote: detail.inputs?.find(
        (input) => input.inputSeq === record(item.payload)?.sourceInputSeq
      )?.text,
      description:
        typeof record(item.payload)?.reason === 'string'
          ? String(record(item.payload)?.reason)
          : undefined,
      title:
        typeof (item.payload as Record<string, unknown> | null)?.question === 'string'
          ? String((item.payload as Record<string, unknown>).question)
          : ''
    })),
    ...pendingApprovals(items).map((approval): HomeTodo => {
      const item = items.find((entry) => entry.itemId === approval.itemId)!;
      const payload = record(item.payload);
      const input = record(decodeCallValue(payload?.input));
      const schedule =
        payload?.tool === 'agenda.events.create' &&
        typeof input?.title === 'string' &&
        typeof input.startsAt === 'string' &&
        typeof input.endsAt === 'string';
      return {
        ...base,
        itemId: approval.itemId,
        approval,
        approvalInput: JSON.stringify(decodeCallValue(payload?.input), null, 2),
        kind: schedule ? 'schedule' : 'approval',
        title: schedule
          ? (input.title as string)
          : [approval.action, approval.target].filter(Boolean).join(' · '),
        description: approval.reason,
        ...(schedule
          ? {
              schedule: {
                startsAt: input.startsAt as string,
                endsAt: input.endsAt as string,
                destination: 'KeeCo 日程'
              },
              sourceQuote: typeof input.text === 'string' ? input.text : undefined
            }
          : {})
      };
    })
  ];
}

export interface HomeProcessingRecord {
  sessionId: string;
  title: string;
  status: 'waiting' | 'reading' | 'completed' | 'failed';
  summary?: string;
  completedAt?: string;
}
export interface HomeProcessingSnapshot {
  pageKey: string;
  startedAt: string;
  completedAt?: string;
  records: HomeProcessingRecord[];
}

/** Every progress update is an actual read receipt. Paging keeps older sessions reachable. */
export async function loadHomeTodos(
  cursor: string | undefined,
  signal: AbortSignal,
  onProgress?: (snapshot: HomeProcessingSnapshot) => void
) {
  const startedAt = new Date().toISOString();
  const page = await listSessions({ limit: 50, cursor });
  const sessions = page.sessions.filter((session) => session.lifecycle === 'open');
  const records: HomeProcessingRecord[] = sessions.map((session) => ({
    sessionId: session.id,
    title: session.title,
    status: 'waiting'
  }));
  const snapshot = (completedAt?: string): HomeProcessingSnapshot => ({
    pageKey: cursor ?? 'first',
    startedAt,
    completedAt,
    records: records.map((record) => ({ ...record }))
  });
  const notify = () => {
    if (!signal.aborted) onProgress?.(snapshot());
  };
  notify();
  const todos: HomeTodo[] = [];
  // Session item projections can lag the approval receipt. Only the run owner
  // decides whether a projected request is still actionable.
  const approvalReads = new Map<string, Promise<Set<string>>>();
  const activeApprovals = (runId: string) => {
    let read = approvalReads.get(runId);
    if (!read) {
      read = apiGet<{
        approvals: { callId: string; requestDigest: string; actionable: boolean }[];
      }>(`/api/v1/runs/${encodeURIComponent(runId)}/approvals`, { signal }).then(
        ({ approvals }) =>
          new Set(
            approvals
              .filter((approval) => approval.actionable)
              .map((approval) => `${approval.callId}:${approval.requestDigest}`)
          )
      );
      approvalReads.set(runId, read);
    }
    return read;
  };
  let failed = 0;
  const truncated = false;
  for (let offset = 0; offset < sessions.length; offset += 3) {
    signal.throwIfAborted();
    await Promise.all(
      sessions.slice(offset, offset + 3).map(async (session, index) => {
        const progress = records[offset + index]!;
        progress.status = 'reading';
        notify();
        try {
          const [detail, result] = await Promise.all([
            getSessionDetail(session.id, signal),
            getSessionItems(session.id, { limit: 1000, signal })
          ]);
          let currentPage = result;
          const entries = [...result.items];
          const seenCursors = new Set<number>();
          while (currentPage.hasMore) {
            signal.throwIfAborted();
            const before = currentPage.before;
            if (before === undefined || seenCursors.has(before))
              throw new Error('会话记录分页不完整，请重试');
            seenCursors.add(before);
            currentPage = await getSessionItems(session.id, { before, limit: 1000, signal });
            entries.unshift(...currentPage.items);
          }
          let nextTodos = homeTodos(detail, entries);
          for (const runId of new Set(
            nextTodos.flatMap((todo) => (todo.approval ? [todo.approval.runId] : []))
          )) {
            const active = await activeApprovals(runId);
            nextTodos = nextTodos.filter(
              ({ approval }) =>
                !approval ||
                approval.runId !== runId ||
                active.has(`${approval.callId}:${approval.requestDigest}`)
            );
          }
          const writable =
            detail.session.lifecycle === 'open' && ['owner', 'editor'].includes(detail.role);
          const decisionItems = entries.filter((item) => {
            const decision = record(record(item.payload)?.decision);
            return (
              decision?.providerKind === 'human' &&
              decision.point === 'agent.failure.recover' &&
              ['pending', 'answered'].includes(String(decision.status))
            );
          });
          if (writable && decisionItems.length) {
            const decisions = await apiGet<{ items: HumanDecisionView[] }>(
              '/api/v1/sessions/' + encodeURIComponent(session.id) + '/human-decisions',
              { signal }
            );
            for (const decision of decisions.items) {
              if (
                decision.point !== 'agent.failure.recover' ||
                !['pending', 'answered'].includes(decision.status)
              )
                continue;
              const item = decisionItems.find(
                (item) => record(record(item.payload)?.decision)?.id === decision.id
              );
              if (item)
                nextTodos.push({
                  sessionId: session.id,
                  sessionTitle: session.title,
                  itemId: item.itemId,
                  kind: 'failure',
                  title: session.title,
                  description: decision.context,
                  decision
                });
            }
          }
          todos.push(...nextTodos);
          progress.status = 'completed';
          const readCalendar = entries.some((item) => {
            const payload = record(item.payload);
            return (
              payload?.tool === 'agenda.events.read' &&
              ['succeeded', 'completed'].includes(String(payload.status))
            );
          });
          progress.summary = currentPage.hasMore
            ? '部分会话记录未读取完整'
            : nextTodos.length
              ? '已提取 ' + nextTodos.length + ' 项待处理'
              : readCalendar
                ? '已读取日程'
                : '无待处理事项';
        } catch (cause) {
          signal.throwIfAborted();
          failed++;
          progress.status = 'failed';
          progress.summary = cause instanceof Error ? cause.message : '读取失败';
        } finally {
          progress.completedAt = new Date().toISOString();
          notify();
        }
      })
    );
  }
  signal.throwIfAborted();
  const processing = snapshot(new Date().toISOString());
  onProgress?.(processing);
  return { todos, failed, truncated, nextCursor: page.nextCursor, processing };
}
