import { meetingJoinUrl, type AgendaEvent, type AgendaSource } from '@keeco/contracts';

/** Content comparison only: never a data entity ID or proof of provider identity. */
export function agendaOccurrenceKey(event: AgendaEvent): string | null {
  if (
    event.status !== 'scheduled' ||
    event.calendarMissing ||
    event.allDay ||
    !event.startsAt ||
    !event.endsAt ||
    !event.joinUrl ||
    !meetingJoinUrl(event.joinUrl)
  )
    return null;
  const start = Date.parse(event.startsAt),
    end = Date.parse(event.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return JSON.stringify([event.title, event.joinUrl, start, end]);
}

export interface AgendaOccurrence {
  event: AgendaEvent;
  members: AgendaEvent[];
}

/** Derived navigation, not a merge: every source keeps its own authority and history. */
export function groupAgendaOccurrences(
  events: AgendaEvent[],
  sources: AgendaSource[]
): AgendaOccurrence[] {
  const available = new Set(
    sources
      .filter((source) => source.enabled && ['manual', 'connected'].includes(source.connection))
      .map((source) => source.id)
  );
  const groups = new Map<string, AgendaEvent[]>();
  for (const event of events) {
    const key =
      (available.has(event.sourceId) && agendaOccurrenceKey(event)) || `event:${event.id}`;
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((members) => {
    // Do not hide separate existing histories or collapse a provider's distinct instances.
    if (
      new Set(members.map((event) => event.sourceId)).size !== members.length ||
      new Set(
        members.flatMap((event) => (event.meetingBinding ? [event.meetingBinding.sessionId] : []))
      ).size > 1
    )
      return members.map((event) => ({ event, members: [event] }));
    const preferred = [...members].sort(
      (a, b) => Number(!!b.meetingBinding) - Number(!!a.meetingBinding) || a.id.localeCompare(b.id)
    );
    return [{ event: preferred[0]!, members }];
  });
}
