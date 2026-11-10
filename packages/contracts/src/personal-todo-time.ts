import type { TodoDetails, TodoTime } from './personal-todos.js';

import { personalWallTime as todoWallTime } from './personal-time-zone.js';
export { todoWallTime };

/** Reject missing DST wall times; choose the earlier occurrence for an ambiguous wall time. */
export function todoWallToInstant(wall: string, timeZone: string): string | null {
  const target = wall.length === 16 ? wall + ':00' : wall;
  const utc = Date.parse(target + 'Z');
  if (!Number.isFinite(utc)) return null;
  const candidates = new Set<number>();
  for (const hours of [-36, -12, 0, 12, 36]) {
    const probe = utc + hours * 3600000;
    const offset = Date.parse(todoWallTime(new Date(probe).toISOString(), timeZone) + 'Z') - probe;
    const candidate = utc - offset;
    if (todoWallTime(new Date(candidate).toISOString(), timeZone) === target)
      candidates.add(candidate);
  }
  return candidates.size ? new Date(Math.min(...candidates)).toISOString() : null;
}
export function todoDate(time: TodoTime, timeZone: string): string {
  return time.kind === 'date' ? time.value : todoWallTime(time.value, timeZone).slice(0, 10);
}
export function todoDueInstant(details: TodoDetails): string | null {
  if (!details.due) return null;
  // Date-only items are due at the end of the date in the selected timezone.
  return details.due.kind === 'instant'
    ? details.due.value
    : todoWallToInstant(details.due.value + 'T23:59:59', details.timeZone);
}
export function nextTodoOccurrence(
  details: TodoDetails,
  index: number,
  anchorDay?: number
): TodoDetails | null {
  const rule = details.recurrence,
    due = details.due;
  if (!rule || !due || (rule.count !== null && index + 1 >= rule.count)) return null;
  const wall =
    due.kind === 'date' ? due.value + 'T00:00:00' : todoWallTime(due.value, details.timeZone);
  const date = new Date(wall + 'Z'),
    original = date.getTime();
  if (rule.frequency === 'monthly') {
    const day = anchorDay ?? date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + rule.interval);
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, last));
  } else if (rule.frequency === 'weekly' && rule.weekdays.length) {
    // Weeks are anchored at the occurrence's Monday; selected days in this week precede interval skipping.
    const startDay = (date.getUTCDay() + 6) % 7;
    for (let i = 1; i <= rule.interval * 7 + 7; i++) {
      const day = new Date(original + i * 86400000);
      if (
        Math.floor((startDay + i) / 7) % rule.interval === 0 &&
        rule.weekdays.includes(day.getUTCDay())
      ) {
        date.setTime(day.getTime());
        break;
      }
    }
  } else {
    let left = rule.interval * (rule.frequency === 'weekly' ? 7 : 1);
    while (left > 0) {
      date.setUTCDate(date.getUTCDate() + 1);
      if (rule.frequency !== 'workdays' || ![0, 6].includes(date.getUTCDay())) left--;
    }
  }
  const nextWall = date.toISOString().slice(0, 19),
    nextDate = nextWall.slice(0, 10);
  if (rule.until && nextDate > rule.until) return null;
  let nextInstant = due.kind === 'instant' ? todoWallToInstant(nextWall, details.timeZone) : null;
  // A recurring time in a DST gap moves forward to the next valid hour that day.
  if (due.kind === 'instant' && !nextInstant)
    nextInstant = todoWallToInstant(
      new Date(date.getTime() + 3600000).toISOString().slice(0, 19),
      details.timeZone
    );
  if (due.kind === 'instant' && !nextInstant) return null;
  const shift = date.getTime() - original;
  const start = details.start
    ? details.start.kind === 'date'
      ? {
          kind: 'date' as const,
          value: new Date(Date.parse(details.start.value + 'T00:00:00Z') + shift)
            .toISOString()
            .slice(0, 10)
        }
      : {
          kind: 'instant' as const,
          value: new Date(
            Date.parse(details.start.value) + Date.parse(nextInstant!) - Date.parse(due.value)
          ).toISOString()
        }
    : null;
  return {
    ...details,
    status: 'pending',
    start,
    due:
      due.kind === 'date'
        ? { kind: 'date', value: nextDate }
        : { kind: 'instant', value: nextInstant! },
    subtasks: details.subtasks.map(({ title }) => ({ title, completed: false })),
    links: details.links.filter((link) => link.kind !== 'calendar')
  };
}
