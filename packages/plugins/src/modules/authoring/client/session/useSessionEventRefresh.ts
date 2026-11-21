import { useEffect, useRef } from 'react';

/** Coalesce a burst without postponing refresh indefinitely during streaming. */
export function useSessionEventRefresh(
  enabled: boolean,
  scope: string,
  eventHead: number,
  refresh: () => unknown
) {
  const latest = useRef(refresh);
  latest.current = refresh;
  const schedule = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const flush = () => {
      if (!pending || timer || document.visibilityState === 'hidden') return;
      timer = setTimeout(() => {
        timer = undefined;
        if (document.visibilityState === 'hidden') return;
        pending = false;
        void latest.current();
      }, 500);
    };
    schedule.current = () => {
      pending = true;
      flush();
    };
    document.addEventListener('visibilitychange', flush);
    return () => {
      clearTimeout(timer);
      schedule.current = () => {};
      document.removeEventListener('visibilitychange', flush);
    };
  }, [enabled, scope]);
  const previous = useRef({ scope, eventHead });
  useEffect(() => {
    const changed = previous.current.scope === scope && previous.current.eventHead !== eventHead;
    previous.current = { scope, eventHead };
    if (changed && enabled) schedule.current();
  }, [enabled, scope, eventHead]);
}
