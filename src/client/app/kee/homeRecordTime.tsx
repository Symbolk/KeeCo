/**
 * Home record timestamps come from local events and cross-device snapshots.
 * The wire contract types them as plain strings without validating the format,
 * and `Intl.DateTimeFormat.format` throws `RangeError: Invalid time value` for
 * an Invalid Date. A single malformed record used to unmount the whole Kee home
 * view. Normalize once so every formatter receives either a valid Date or
 * nothing, and the "time not recorded" fallback stays reachable.
 */
export function parseHomeRecordTime(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function HomeTime({
  value,
  formatter
}: {
  value: string | undefined;
  formatter: Intl.DateTimeFormat;
}) {
  const date = parseHomeRecordTime(value);
  return date ? <time dateTime={value}>{formatter.format(date)}</time> : null;
}
