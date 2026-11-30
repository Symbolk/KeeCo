import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Bot, Video, Volume2 } from 'lucide-react';
import type { BrowserPageTab } from '@keeco/contracts/interaction';
import { interactionsApi } from '@keeco/shared/api/interactions';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SidebarIconButton, SidebarLink } from '@keeco/components/advanced/SidebarNavigation';
import { Popover } from '@keeco/components/basic';
import { getSessionDetail } from './sessionApi';
import { sessionTitle } from './sessionTitle';
import type { SessionSummary } from './types';
import './BrowserActivityIndicator.css';

interface Location {
  resourceId: string;
  page: BrowserPageTab;
  session?: SessionSummary;
}
const Context = createContext<readonly Location[]>([]);

/**
 * Poll cadence while background pages exist: the locator has to react to
 * playback and agent activity as it happens.
 */
const ACTIVE_INTERVAL_MS = 2_000;
/**
 * Idle back-off. Most sessions never open a background page, and the idle
 * response is an empty list, so polling it every 2s only burns requests and
 * battery for a locator that stays hidden. Idle polls step through these
 * intervals and reset to `ACTIVE_INTERVAL_MS` as soon as a resource appears.
 */
const IDLE_INTERVAL_MS = [5_000, 15_000] as const;

/** First idle poll keeps the active cadence, then each miss steps down once. */
export function nextDelay(idlePolls: number): number {
  if (idlePolls <= 1) return ACTIVE_INTERVAL_MS;
  return IDLE_INTERVAL_MS[Math.min(idlePolls - 2, IDLE_INTERVAL_MS.length - 1)]!;
}

/** One owner-authorized poll for the whole sidebar, independent of mounted tabs. */
export function BrowserActivityProvider({
  enabled,
  children
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const [locations, setLocations] = useState<readonly Location[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const sessions = new Map<string, { value: SessionSummary; at: number }>();
    let disposed = false;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // How many consecutive idle polls we have taken; drives the back-off step.
    let idlePolls = 0;
    const refresh = async () => {
      clearTimeout(timer);
      if (disposed || controller || document.hidden) return;
      const current = new AbortController();
      controller = current;
      try {
        const { resources } = await interactionsApi.browserActivity(current.signal);
        // A resource means the locator is about to show something, so return
        // to the fast cadence; an empty list only grows the idle back-off.
        idlePolls = resources.length ? 0 : idlePolls + 1;
        const ids = new Set(resources.flatMap((resource) => resource.sessionIds));
        for (const id of sessions.keys()) if (!ids.has(id)) sessions.delete(id);
        await Promise.all(
          [...ids].map(async (id) => {
            if (Date.now() - (sessions.get(id)?.at ?? 0) < 30000) return;
            try {
              const { session } = await getSessionDetail(id, current.signal);
              sessions.set(id, { value: session, at: Date.now() });
            } catch {
              sessions.delete(id);
            }
          })
        );
        if (disposed || current.signal.aborted) return;
        setLocations(
          resources.flatMap((resource) =>
            !resource.sessionIds.length
              ? resource.pages.map((page) => ({ resourceId: resource.resourceId, page }))
              : resource.sessionIds.flatMap((id) => {
                  const session = sessions.get(id)?.value;
                  return session
                    ? resource.pages.map((page) => ({
                        resourceId: resource.resourceId,
                        page,
                        session
                      }))
                    : [];
                })
          )
        );
      } catch {
        // A failed poll is treated as idle: the locator is hidden anyway, and
        // backing off keeps a broken provider from being retried every 2s.
        idlePolls += 1;
        if (!disposed && !current.signal.aborted) setLocations([]);
      } finally {
        controller = undefined;
        if (!disposed && !document.hidden)
          timer = setTimeout(() => void refresh(), nextDelay(idlePolls));
      }
    };
    const visibility = () => {
      clearTimeout(timer);
      if (document.hidden) controller?.abort();
      else {
        // Coming back to the tab is a fresh look: drop any back-off so the
        // locator is not stuck waiting out an idle interval the user never saw.
        idlePolls = 0;
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', visibility);
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [enabled]);
  return <Context.Provider value={enabled ? locations : []}>{children}</Context.Provider>;
}

function status(page: BrowserPageTab) {
  return [
    page.media?.audio && interfaceCopy('音频播放中'),
    page.media?.video && interfaceCopy('视频播放中'),
    page.activity && interfaceCopy('智能体正在操作网页')
  ]
    .filter(Boolean)
    .join(' · ');
}

export function browserActivityHref(location: Location) {
  const query = new URLSearchParams({ browserResource: location.resourceId });
  if (location.page.target) query.set('browserPage', location.page.target.observationId);
  return `${location.session ? '/session/' + encodeURIComponent(location.session.id) : '/session'}?${query}`;
}

export function BrowserActivityIndicator({
  sessionId,
  projectIds
}: {
  sessionId?: string;
  projectIds?: readonly string[];
}) {
  useInterfaceLanguage();
  const [open, setOpen] = useState(false);
  const all = useContext(Context);
  const locations = [
    ...new Map(
      all
        .filter(
          (entry) =>
            (!sessionId || entry.session?.id === sessionId) &&
            (!projectIds ||
              (entry.session?.projectId && projectIds.includes(entry.session.projectId)))
        )
        .map((entry) => [entry.resourceId + ':' + entry.page.targetRef, entry])
    ).values()
  ];
  if (!locations.length) return null;
  const Icon = locations.some((entry) => entry.page.media?.audio)
    ? Volume2
    : locations.some((entry) => entry.page.media?.video)
      ? Video
      : Bot;
  const title = locations
    .map(
      (entry) =>
        `${status(entry.page)} · ${entry.page.title || entry.page.url} · ${entry.session ? sessionTitle(entry.session) : interfaceCopy('未发送的会话')}`
    )
    .join('\n');
  const label =
    locations.length === 1 ? title : interfaceCopy('后台网页（{{v0}}）', { v0: locations.length });
  if (locations.length === 1)
    return (
      <SidebarLink
        kind="icon"
        className="sess-browser-activity"
        to={browserActivityHref(locations[0])}
        aria-label={label}
        title={title}
      >
        <Icon size={14} aria-hidden />
      </SidebarLink>
    );
  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      content={
        <div className="sess-browser-activity-menu">
          {locations.map((entry) => (
            <SidebarLink
              key={entry.resourceId + ':' + entry.page.targetRef}
              kind="menu"
              to={browserActivityHref(entry)}
              onClick={() => setOpen(false)}
            >
              <span>
                <strong>{entry.page.title || entry.page.url}</strong>
                <small>
                  {status(entry.page)} ·{' '}
                  {entry.session ? sessionTitle(entry.session) : interfaceCopy('未发送的会话')}
                </small>
                <small>{entry.page.url}</small>
              </span>
            </SidebarLink>
          ))}
        </div>
      }
    >
      <SidebarIconButton
        className="sess-browser-activity"
        aria-label={label}
        aria-expanded={open}
        title={title}
      >
        <Icon size={14} aria-hidden />
      </SidebarIconButton>
    </Popover>
  );
}

/** The locator is a sibling link, never an interactive child of the session link. */
export function BrowserActivityRow({
  sessionId,
  children
}: {
  sessionId: string;
  children: ReactNode;
}) {
  const locations = useContext(Context);
  if (!locations.some((entry) => entry.session?.id === sessionId)) return children;
  return (
    <div className="sess-browser-activity-row">
      {children}
      <BrowserActivityIndicator sessionId={sessionId} />
    </div>
  );
}
