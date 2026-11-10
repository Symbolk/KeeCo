import { useEffect, useState } from 'react';

/** Animate only new live text; history and authoritative corrections render immediately. */
export function useCollaborationTypewriter(text: string, active: boolean): string {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (shown === text) return;
    const timer = window.setInterval(() => {
      setShown((previous) => {
        if (
          !active ||
          !text.startsWith(previous) ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        )
          return text;
        const remaining = Array.from(text.slice(previous.length));
        return previous + remaining.slice(0, Math.max(1, Math.ceil(remaining.length / 6))).join('');
      });
    }, 24);
    return () => window.clearInterval(timer);
  }, [text, active, shown]);
  // A new run, a corrected result or completion must never replay stale text.
  if (!active || !text.startsWith(shown)) return text;
  return shown;
}
