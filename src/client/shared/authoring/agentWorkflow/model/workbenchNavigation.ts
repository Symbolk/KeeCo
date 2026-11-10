/** Updating the current debug execution reference keeps the same mounted editor and draft. */
export function isDebugExecutionLocationUpdate(
  current: { pathname: string; search: string; hash?: string },
  next: { pathname: string; search: string; hash?: string }
): boolean {
  if (current.pathname !== next.pathname || current.hash !== next.hash) return false;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  for (const key of ['execution', 'view', 'node']) {
    before.delete(key);
    after.delete(key);
  }
  return before.toString() === after.toString();
}
