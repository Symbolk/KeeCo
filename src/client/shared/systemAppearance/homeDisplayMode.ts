import { useCallback, useSyncExternalStore } from 'react';
export type HomeDisplayMode = 'cards' | 'list';
const changed = 'keeco:home-display-mode';
const keyOf = (accountId?: string) => `keeco.home-display-mode.v1:${accountId ?? 'guest'}`;
export function readHomeDisplayMode(accountId?: string): HomeDisplayMode {
  try {
    return localStorage.getItem(keyOf(accountId)) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}
export function setHomeDisplayMode(value: HomeDisplayMode, accountId?: string) {
  // A storage error remains a failed save; never report an in-memory fallback as persisted.
  localStorage.setItem(keyOf(accountId), value);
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
export function useHomeDisplayMode(accountId?: string) {
  const value = useSyncExternalStore(
    subscribe,
    () => readHomeDisplayMode(accountId),
    () => 'cards' as const
  );
  const save = useCallback(
    (next: HomeDisplayMode) => setHomeDisplayMode(next, accountId),
    [accountId]
  );
  return [value, save] as const;
}
