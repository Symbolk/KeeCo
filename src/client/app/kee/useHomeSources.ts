import { useQueries, useQuery } from '@tanstack/react-query';
import { apiGet } from '@keeco/shared/api';
import { adaptiveRefetchInterval } from '@keeco/shared/hooks/adaptiveRefetchInterval';
import type { KeeEvent, KeeActivity } from '@keeco/contracts';
import { getSessionDetail, getSessionItems, listSessionGoals } from '../session/sessionApi';
import { personalCompanionApi } from '../session/personalCompanionApi';
import type { SessionSource, SessionFacts } from './homeRecords';

async function readSession(
  source: SessionSource,
  signal: AbortSignal,
  pages: number
): Promise<SessionFacts> {
  const [detail, goals, memory, first] = await Promise.all([
    source.reviewInputs ? Promise.resolve(null) : getSessionDetail(source.id, signal),
    source.reviewInputs ? Promise.resolve({ goals: [] }) : listSessionGoals(source.id),
    source.reviewInputs
      ? Promise.resolve(null)
      : apiGet<{ text: string; revision: number }>(
          '/api/v1/sessions/' + encodeURIComponent(source.id) + '/memory',
          { signal }
        ),
    getSessionItems(source.id, { limit: 60, signal })
  ]);
  if (source.privateChat && !detail?.session.personalCompanion)
    throw new Error('私人会话归属已变化。');
  const items = new Map(first.items.map((i) => [i.itemId, i]));
  let page = first;
  for (let n = 1; n < pages && page.hasMore && page.before !== undefined; n++) {
    const next = await getSessionItems(source.id, { limit: 60, before: page.before, signal });
    if (next.policyRevision !== first.policyRevision || next.before === page.before)
      throw new Error('会话范围已变化，请重新读取。');
    for (const item of next.items) if (!items.has(item.itemId)) items.set(item.itemId, item);
    page = next;
  }
  if (
    detail &&
    first.policyRevision !== undefined &&
    first.policyRevision !== detail.session.policyRevision
  )
    throw new Error('会话权限已变化，请重新读取。');
  return { detail, goals: goals.goals, memory, items: [...items.values()], more: !!page.hasMore };
}
const homeEventsRefetchInterval = adaptiveRefetchInterval<{
  events: KeeEvent[];
  subjectId: string;
  activity: KeeActivity[];
}>({
  activeMs: 6000,
  maxMs: 30_000,
  isActive: (data) => Boolean(data?.events.some((event) => event.state === 'pending'))
});

const homeChatRefetchInterval = adaptiveRefetchInterval({ activeMs: 6000, maxMs: 30_000 });
const homeSessionRefetchInterval = adaptiveRefetchInterval<SessionFacts>({
  activeMs: 6000,
  maxMs: 30_000,
  isActive: (facts) =>
    Boolean(
      facts?.detail?.liveRun &&
      facts.detail.session.lifecycle === 'open' &&
      !facts.detail.session.dispatchPaused
    )
});

export function useHomeSources(
  owner: string | undefined,
  tenant: string | undefined,
  userId: string | undefined,
  enabled: boolean,
  pages: Record<string, number>
) {
  const scope = [owner, tenant, userId];
  const options = { enabled, retry: false as const, gcTime: 0 };
  const events = useQuery({
    ...options,
    refetchInterval: homeEventsRefetchInterval,
    queryKey: ['kee-events', ...scope, 'home'],
    queryFn: ({ signal }) =>
      apiGet<{ events: KeeEvent[]; subjectId: string; activity: KeeActivity[] }>(
        '/api/v1/kee/home',
        { signal }
      )
  });
  const chat = useQuery({
    ...options,
    refetchInterval: homeChatRefetchInterval,
    queryKey: ['kee-private-session', ...scope],
    queryFn: personalCompanionApi.read
  });
  const sources: SessionSource[] = [];
  if (enabled && chat.isSuccess && chat.data.companion) {
    sources.push({ id: chat.data.companion.sessionId, title: '你和 Kee', privateChat: true });
    for (const handoff of chat.data.handoffs)
      if (!sources.some((s) => s.id === handoff.id))
        sources.push({ id: handoff.id, title: handoff.title, privateChat: false });
  }
  // Outside Kee's own conversations, expose only a response pinned to a review of the
  // exact native input used by Kee. Co-membership and unrelated turns are insufficient.
  if (enabled && events.isSuccess) {
    const known = new Map(sources.map((s) => [s.id, s]));
    for (const e of events.data.events) {
      if (e.state !== 'participated' || !e.evidence.length) continue;
      let source = known.get(e.sessionId);
      if (!source) {
        source = {
          id: e.sessionId,
          title: e.sessionTitle,
          privateChat: false,
          reviewInputs: new Set()
        };
        known.set(source.id, source);
        sources.push(source);
      }
      for (const note of e.evidence) source.reviewInputs?.add(note.inputId);
    }
  }
  const sessions = useQueries({
    queries: sources.map((s) => ({
      ...options,
      refetchInterval: s.reviewInputs ? 60_000 : homeSessionRefetchInterval,
      queryKey: [
        'kee-home-session',
        ...scope,
        s.id,
        s.reviewInputs ? 'reviews' : 'session',
        pages[s.id] ?? 1
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) => readSession(s, signal, pages[s.id] ?? 1)
    }))
  });
  return { events, chat, sources, sessions };
}
