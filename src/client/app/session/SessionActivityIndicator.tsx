import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CircleHelp, Clock3, Loader2 } from 'lucide-react';
import { productStatusPresentation } from '@keeco/components/basic/ProductStatus';
import { listSessions } from './sessionApi';

export type SessionActivityState = 'running' | 'waiting' | 'queued';
export interface ActiveSessionActivity {
  id: string;
  projectId?: string | null;
  activity?: SessionActivityState | null;
}
export function liveSessionActivity(run: unknown): SessionActivityState | null {
  if (!run || typeof run !== 'object' || !('status' in run)) return null;
  if (run.status === 'running') return 'running';
  if (run.status === 'queued' || run.status === 'pending') return 'queued';
  if (run.status === 'waiting') return 'waiting';
  return null;
}
const ActivityContext = createContext<ReadonlyMap<string, SessionActivityState>>(new Map());

/** The active conversation streams immediately; other rows use the authorized live-run roster. */
export function SessionActivityProvider({
  active,
  enabled,
  children
}: {
  active: ActiveSessionActivity | null;
  enabled: boolean;
  children: ReactNode;
}) {
  const [roster, setRoster] = useState<ReadonlyMap<string, SessionActivityState>>(new Map());
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        if (document.visibilityState !== 'hidden') {
          const next = new Map<string, SessionActivityState>();
          let cursor: string | undefined;
          do {
            const page = await listSessions({ runningOnly: true, limit: 100, cursor });
            if (cancelled) return;
            for (const session of page.sessions) {
              const activity = liveSessionActivity(session.liveRun);
              if (activity) next.set(session.id, activity);
            }
            cursor = page.nextCursor;
          } while (cursor);
          setRoster(next);
        }
      } catch {
        // Do not keep claiming a background run is active after losing its source.
        if (!cancelled) setRoster(new Map());
      } finally {
        if (!cancelled) timer = setTimeout(() => void refresh(), 5000);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled]);
  const activities = new Map(enabled ? roster : []);
  if (enabled && active?.activity) activities.set(active.id, active.activity);
  else if (active && active.activity !== undefined) activities.delete(active.id);
  return <ActivityContext.Provider value={activities}>{children}</ActivityContext.Provider>;
}

export function SessionActivityIndicator({ sessionId }: { sessionId: string }) {
  const activity = useContext(ActivityContext).get(sessionId);
  if (!activity) return null;
  const Icon = activity === 'running' ? Loader2 : activity === 'waiting' ? CircleHelp : Clock3;
  const label = productStatusPresentation('task', activity).label;
  return (
    <span
      className="sess-list-activity"
      data-state={activity}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={14} className={activity === 'running' ? 'sess-spinner' : undefined} aria-hidden />
    </span>
  );
}
