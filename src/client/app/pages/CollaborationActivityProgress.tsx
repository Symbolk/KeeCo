/** Shared by agent, Harness and plugin process cards. Missing totals stay indeterminate. */
export function CollaborationActivityProgress({
  label,
  completed,
  total
}: {
  label: string;
  completed?: number;
  total?: number;
}) {
  const known =
    Number.isSafeInteger(completed) &&
    Number.isSafeInteger(total) &&
    total! > 0 &&
    completed! >= 0 &&
    completed! <= total!;
  return (
    <div
      className={`collaboration-activity-progress${known ? '' : ' is-indeterminate'}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={known ? 0 : undefined}
      aria-valuemax={known ? total : undefined}
      aria-valuenow={known ? completed : undefined}
    >
      <i style={known ? { width: `${(completed! / total!) * 100}%` } : undefined} />
    </div>
  );
}
