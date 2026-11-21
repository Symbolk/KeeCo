import { formatDateTime } from '@keeco/shared/dateTime';
import type { AgendaEvent } from '@keeco/contracts';
export const time = (value: string | null) => (value ? formatDateTime(value) : '时间待确认');
export function agendaTimeLabel(event: AgendaEvent) {
  if (event.calendarDates) {
    const lastDay = new Date(Date.parse(`${event.calendarDates.end}T00:00:00.000Z`) - 86400000)
      .toISOString()
      .slice(0, 10);
    return `${event.calendarDates.start}${lastDay !== event.calendarDates.start ? ` — ${lastDay}` : ''} · 全天`;
  }
  return `${time(event.startsAt)}${event.allDay ? ' · 全天' : ''}${event.endsAt ? ` — ${time(event.endsAt)}` : ''}`;
}
