/** Application release floors; wire versions are negotiated separately. */
export function meetsMinimumVersion(actual: unknown, minimum: string): boolean {
  if (typeof actual !== 'string') return false;
  const parse = (value: string) =>
    /^(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?$/.exec(value)?.slice(1).map(Number);
  const left = parse(actual),
    right = parse(minimum);
  if (!left || !right || [...left, ...right].some((value) => !Number.isSafeInteger(value)))
    return false;
  for (let i = 0; i < 3; i++) {
    if (left[i]! !== right[i]!) return left[i]! > right[i]!;
  }
  return !actual.split('+')[0]!.includes('-') || minimum.includes('-');
}
