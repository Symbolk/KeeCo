import { useSyncExternalStore } from 'react';
import { hasMobileNativeCarrier } from '../api/mobileNativeTransport';
import { useCompactViewport } from './useCompactViewport';

const query = '(pointer: coarse)';
function subscribe(listener: () => void) {
  const media = window.matchMedia?.(query);
  media?.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}

/** Phone reading policy, not a resource grant. Narrow desktop windows retain editing. */
export function useFileReadOnlyPresentation() {
  const compact = useCompactViewport();
  const touch = useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query).matches ?? false,
    () => false
  );
  return hasMobileNativeCarrier() || (compact && touch);
}
