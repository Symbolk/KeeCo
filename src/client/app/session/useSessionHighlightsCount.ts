/**
 * Session toolbar count badge: initial fetch plus refresh whenever a mark
 * lands anywhere in the app (HIGHLIGHTS_CHANGED_EVENT). No polling while the
 * card is closed — discovery updates surface the next time it opens.
 */
import { useEffect, useState } from 'react';
import { sessionHighlightsCount } from '../../shared/api/highlights';
import { HIGHLIGHTS_CHANGED_EVENT } from './highlightsShared';

export function useSessionHighlightsCount(sessionId: string | null): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setCount(null);
      return;
    }
    let cancelled = false;
    const refresh = () => {
      void sessionHighlightsCount(sessionId)
        .then((value) => {
          if (!cancelled) setCount(value);
        })
        .catch(() => undefined);
    };
    setCount(null);
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 20_000);
    window.addEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(HIGHLIGHTS_CHANGED_EVENT, refresh);
    };
  }, [sessionId]);

  return count;
}
