// @omniroute MIT; upstream pin and changes in upstream/omniroute.json.
/** Dot-path reader restricted to plain objects/arrays (no prototypes). */
export function readPath(value: unknown, path: string): unknown {
  if (!path) return value;
  let current: unknown = value;
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Non-empty string from a dot path, or null. */
export function readStringPath(value: unknown, path: string): string | null {
  const found = readPath(value, path);
  return typeof found === 'string' && found.trim() ? found : null;
}

export function isDoneStatus(
  status: unknown,
  done: string[],
  failed: string[]
): 'done' | 'failed' | 'pending' {
  if (typeof status !== 'string') return 'pending';
  const normalized = status.trim().toLowerCase();
  const failedNormalized = failed.map((s) => s.trim().toLowerCase());
  const doneNormalized = done.map((s) => s.trim().toLowerCase());
  if (failedNormalized.includes(normalized)) return 'failed';
  if (doneNormalized.includes(normalized)) return 'done';
  if (['failed', 'error', 'cancelled', 'canceled'].includes(normalized)) return 'failed';
  if (['completed', 'succeeded', 'success', 'done'].includes(normalized)) return 'done';
  return 'pending';
}
