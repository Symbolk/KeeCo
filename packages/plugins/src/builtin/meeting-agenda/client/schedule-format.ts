import {
  todoWallToInstant,
  todoWallTime,
  type AgendaEvent,
  type AgendaProvider,
  type AgendaSource
} from '@keeco/contracts';

const providerName: Record<AgendaProvider, string> = {
  keeco: '本机',
  feishu: '飞书',
  'tencent-meeting': '腾讯会议',
  wecom: '企业微信',
  dingtalk: '钉钉',
  outlook: 'Outlook',
  google: 'Google 日历',
  'system-calendar': '系统日历'
};

const weekdays = '日一二三四五六';

export function agendaSourceName(source: Pick<AgendaSource, 'provider' | 'label'>): string {
  const prefix = providerName[source.provider];
  const name =
    source.provider === 'keeco' && (source.label === 'KeeCo 日程' || source.label === '本机')
      ? '我的日程'
      : source.label;
  if (name === prefix || name.startsWith(`${prefix} · `)) return name;
  return `${prefix} · ${name}`;
}

export function agendaZone(zone: string, at = new Date()) {
  const wall = todoWallTime(at.toISOString(), zone);
  const minutes = Math.round((Date.parse(`${wall}Z`) - at.getTime()) / 60000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const offset = `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
  const title =
    zone === 'Asia/Shanghai' || zone === 'Asia/Chongqing' || zone === 'Asia/Harbin'
      ? '北京时间'
      : (new Intl.DateTimeFormat('zh-CN', { timeZone: zone, timeZoneName: 'longGeneric' })
          .formatToParts(at)
          .find((part) => part.type === 'timeZoneName')?.value ?? zone);
  return { zone, offset, label: `${title} · ${offset}` };
}

export function viewerZone(at = new Date()) {
  return agendaZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', at);
}

/** A displayed local zone follows DST; an explicitly entered UTC offset stays fixed. */
export function agendaDraftInstant(
  wall: string,
  value: string,
  local: ReturnType<typeof agendaZone>
) {
  if (value === local.label) return todoWallToInstant(wall, local.zone);
  const match = /^(?:UTC)?([+-])(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match || !wall) return null;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 14 || minutes > 59 || (hours === 14 && minutes !== 0)) return null;
  const instant = wall + match[1] + match[2] + ':' + match[3];
  return Number.isFinite(Date.parse(instant)) ? instant : null;
}

export function eventZone(event: AgendaEvent, fallback = viewerZone().zone) {
  const at = event.startsAt ? new Date(event.startsAt) : new Date();
  if (event.timeZone) {
    try {
      return agendaZone(event.timeZone, at);
    } catch {
      /* Stored zone names from older rows can be unreadable. */
    }
  }
  return agendaZone(fallback, at);
}

export function validAgendaDay(value: string | null): value is string {
  if (!value || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || value.startsWith('9999')) return false;
  const date = civilDate(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function civilDate(key: string) {
  return new Date(`${key}T12:00:00Z`);
}

export function addDays(key: string, days: number) {
  const date = civilDate(key);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekStart(key: string) {
  return addDays(key, -((civilDate(key).getUTCDay() + 6) % 7));
}

export function monthDay(key: string) {
  const date = civilDate(key);
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

export function monthTitle(key: string) {
  const date = civilDate(key);
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月`;
}

export function dayHeading(key: string, today: string) {
  const date = civilDate(key);
  const weekday = `周${weekdays[date.getUTCDay()]}`;
  if (key === today) return `今天 · ${monthDay(key)}`;
  if (key === addDays(today, 1)) return `明天 · ${monthDay(key)}`;
  return `${monthDay(key)} · ${weekday}`;
}

export function weekdayLabel(key: string) {
  return weekdays[civilDate(key).getUTCDay()]!;
}

export function dateNumber(key: string) {
  return String(civilDate(key).getUTCDate());
}

export function eventDateKey(event: AgendaEvent, zone: string) {
  if (event.calendarDates) return event.calendarDates.start;
  if (!event.startsAt) return null;
  return todoWallTime(event.startsAt, zone).slice(0, 10);
}

export function clock(iso: string, zone: string) {
  return todoWallTime(iso, zone).slice(11, 16);
}

export function observedLabel(iso: string | undefined, zone: string) {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const wall = todoWallTime(iso, zone);
  const [date, time] = wall.split('T');
  const [, month, day] = date!.split('-');
  return `${Number(month)}月${Number(day)}日 ${time!.slice(0, 5)}`;
}

export function detailWhen(event: AgendaEvent, zone: string) {
  const key = eventDateKey(event, zone);
  if (!key) return '时间待确认';
  const weekday = `周${weekdayLabel(key)}`;
  if (event.allDay || event.calendarDates) {
    const end = event.calendarDates && addDays(event.calendarDates.end, -1);
    return `${monthDay(key)} ${weekday}${end && end !== key ? ' — ' + monthDay(end) : ''} · 全天`;
  }
  const start = event.startsAt ? clock(event.startsAt, zone) : '';
  const endDay = event.endsAt && todoWallTime(event.endsAt, zone).slice(0, 10);
  const end = event.endsAt
    ? (endDay && endDay !== key ? monthDay(endDay) + ' ' : '') + clock(event.endsAt, zone)
    : '';
  return `${monthDay(key)} ${weekday} · ${start}${end ? `—${end}` : ''}`;
}
