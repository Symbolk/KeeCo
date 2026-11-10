export const dateFormat = 'YYYY-MM-DD';
export const dateTimeFormat = 'YYYY-MM-DD HH:mm:ss';
export const wallTimeFormat = 'YYYY-MM-DD[T]HH:mm:ss';

/** Numeric local display, independent of browser locale punctuation and hour cycle. */
export function formatDateTime(
  value: string | null | undefined,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
): string {
  if (!value) return '未设置';
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return '时间无效';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}
