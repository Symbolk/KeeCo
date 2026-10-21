import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia('(max-width: 767px)');
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** Responsive layout follows the viewport independently of stored preferences or platform. */
export function useCompactViewport() {
  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches,
    () => false
  );
}
