import { useCallback, useRef } from 'react';
import type { RegisterFileGuard } from './ProjectFileEditor';

export function useWorkspaceGuards() {
  const guards = useRef(new Map<string, () => boolean | Promise<boolean>>());
  const register = useCallback<RegisterFileGuard>((key, guard) => {
    if (guard) guards.current.set(key, guard);
    else guards.current.delete(key);
  }, []);
  const canClose = useCallback(async (key: string) => guards.current.get(key)?.() ?? true, []);
  const canLeave = useCallback(async () => {
    for (const guard of guards.current.values()) if (!(await guard())) return false;
    return true;
  }, []);
  return { register, canClose, canLeave };
}
