import { useCallback, useSyncExternalStore } from 'react';

export type MessageAppendMode = 'queue' | 'immediate';
const changed = 'keeco:message-append-mode';
const fallback = new Map<string, MessageAppendMode>();
const keyOf = (userId?: string) => `keeco.message-append-mode.v1:${userId ?? 'guest'}`;

export function readMessageAppendMode(userId?: string): MessageAppendMode {
  const key = keyOf(userId);
  if (fallback.has(key)) return fallback.get(key)!;
  try {
    return window.localStorage.getItem(key) === 'immediate' ? 'immediate' : 'queue';
  } catch {
    return 'queue';
  }
}

export function setMessageAppendMode(mode: MessageAppendMode, userId?: string) {
  const key = keyOf(userId);
  try {
    window.localStorage.setItem(key, mode);
    fallback.delete(key);
  } catch {
    fallback.set(key, mode);
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useMessageAppendMode(userId?: string) {
  const mode = useSyncExternalStore(
    subscribe,
    () => readMessageAppendMode(userId),
    () => 'queue' as const
  );
  const setMode = useCallback(
    (next: MessageAppendMode) => setMessageAppendMode(next, userId),
    [userId]
  );
  return [mode, setMode] as const;
}
