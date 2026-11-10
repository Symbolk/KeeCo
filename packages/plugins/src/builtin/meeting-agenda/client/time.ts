import type { AgendaEvent } from '@keeco/contracts';
export const time = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-CN', {
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
    : '时间待确认';
const calendarDateLabel = (value: string) =>
  new Date(`${value}T00:00:00.000Z`).toLocaleDateString('zh-CN', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric'
  });
export function agendaTimeLabel(event: AgendaEvent) {
  if (event.calendarDates) {
    const lastDay = new Date(Date.parse(`${event.calendarDates.end}T00:00:00.000Z`) - 86400000)
      .toISOString()
      .slice(0, 10);
    return `${calendarDateLabel(event.calendarDates.start)}${lastDay !== event.calendarDates.start ? ` — ${calendarDateLabel(lastDay)}` : ''} · 全天`;
  }
  return `${time(event.startsAt)}${event.allDay ? ' · 全天' : ''}${event.endsAt ? ` — ${time(event.endsAt)}` : ''}`;
}
