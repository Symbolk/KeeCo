import { RemoteSessionNavigation } from './RemoteSessionNavigation';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  SidebarLink,
  SidebarIconButton,
  SidebarSectionButton
} from '@keeco/components/advanced/SidebarNavigation';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useNativeOverlayBackClaim } from '../../shared/hooks/useNativeBackIntent';
import { isDesktopHome } from '../desktop/isDesktopHome';
import { isSettingsManagedPath, settingsPageTitle } from '../settings/settingsNavigation';
import { useHostFeature } from '../../shared/host/useHostFeature';
import '../workspace/MobileNavigation.css';
import { MeetingAgendaNavigation } from '@keeco/plugins/builtin/meeting-agenda/client';
/**
 * 统一 Session — layout shell (US10): history sidebar + the session surface.
 * The application host retains one history sidebar, shown within the home area.
 * Nested session routes reuse its context. History and conversation share the
 * same Session authority.
 */

import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Heart, PanelLeft, Plus, Search, X } from 'lucide-react';
import { NavigationMenuIcon } from '@keeco/components/basic/NavigationMenuIcon';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { hasOwnedRouteBack, useNativeRouteBackClaim } from '../../shared/hooks/useNativeBackIntent';
import { listSessions } from './sessionApi';
import { ProjectNavigation, type ProjectDisplayMode } from './ProjectNavigation';
import './session.css';
import type { SessionSummary } from './types';
import { NativeAgentBadge } from '../permissions/NativeAgentBadge';
import { SessionProjectMenu } from './SessionProjectMenu';
import { PinnedSessions } from './PinnedSessions';

export interface SessionLayoutContext {
  setProjectFilesOpener?: (open: ((id: string, name: string) => void) | undefined) => void;
  openProjectFiles?: (id: string, name: string) => void;
  mobileHistory?: ReactNode;
  recentHistory?: {
    sessions: SessionSummary[];
    loading: boolean;
    error?: string | undefined;
  };
  mobileSidebarHistory?: ReactNode;
  toggleHistory: () => void;
  beforeNavigate?: () => boolean;
  historyOpen: boolean;
  refreshHistory: () => void;
  setDraftNavigationGuard?: (guard: (() => boolean) | undefined) => void;
  reportActiveSession?: (session: { id: string; projectId?: string | null } | null) => void;
}

const SharedSessionLayout = createContext<SessionLayoutContext | undefined>(undefined);
export function useSharedSessionLayout() {
  useInterfaceLanguage();
  return useContext(SharedSessionLayout);
}

interface SessionLayoutProps {
  children?: ReactNode;
  navigation?: ReactNode;
  /** Session/project navigation belongs to the home area, not other applications. */
  historyAvailable?: boolean;
  /**
   * Host-owned refusal for a native hardware-BACK route pop (the workspace
   * host's document-dirty warnings). Returning false refuses the pop, the
   * same protection beforeunload gives the page on the web.
   */
  routeBackRefusal?: () => boolean;
}

/** Nested session routes reuse the host's history rather than mount a second sidebar. */
export default function SessionLayout(props: SessionLayoutProps) {
  useInterfaceLanguage();
  const shared = useSharedSessionLayout();
  if (shared) return <Outlet context={shared} />;
  return <SessionLayoutHost {...props} />;
}

function SessionLayoutHost({
  children,
  navigation,
  historyAvailable = true,
  routeBackRefusal
}: SessionLayoutProps) {
  const interfaceLanguage = useInterfaceLanguage();
  const companionAvailable = useHostFeature('personalCompanion');
  const projectFilesOpener = useRef<((id: string, name: string) => void) | undefined>(undefined);
  const setProjectFilesOpener = useCallback(
    (open: ((id: string, name: string) => void) | undefined) => {
      projectFilesOpener.current = open;
    },
    []
  );
  const location = useLocation();
  const navigate = useNavigate();
  const navigationGuard = useRef<(() => boolean) | undefined>(undefined);
  const setDraftNavigationGuard = useCallback((guard: (() => boolean) | undefined) => {
    navigationGuard.current = guard;
  }, []);
  const mobile = useCompactViewport();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const [searchOpen, setSearchOpen] = useState(false);
  const desktopWindow = useDesktopWindow();
  useEffect(() => {
    if (navigation || desktopWindow?.foreground === false || !historyAvailable) return;
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element && event.target.closest('[role="dialog"]'))
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    // Let the focused editor handle its own shortcuts before opening global search.
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [desktopWindow?.foreground, historyAvailable, navigation]);
  useEffect(() => {
    if (!historyAvailable) setSearchOpen(false);
  }, [historyAvailable]);
  const activeId = location.pathname.startsWith('/session/')
    ? location.pathname.split('/')[2]
    : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, reportActiveSession] = useState<{
    id: string;
    projectId?: string | null;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(() => !mobile);
  const historyVisible = (mobile || historyAvailable) && historyOpen;
  const mobileHome = mobile && Boolean(navigation) && isDesktopHome(location);
  const settingsSurface = isSettingsManagedPath(location.pathname);
  const settingsDetail =
    settingsSurface &&
    (location.pathname !== '/settings' || Boolean(location.search || location.hash));
  const settingsReturnTo = location.state?.settingsReturnTo;
  const lastContentLocation = useRef('/');
  useEffect(() => {
    if (!settingsSurface) lastContentLocation.current = location.pathname + location.search;
  }, [settingsSurface, location.pathname, location.search]);
  const closeSettings = () => {
    if (!context.beforeNavigate?.()) return;
    navigate(
      typeof settingsReturnTo === 'string' &&
        settingsReturnTo.startsWith('/') &&
        !settingsReturnTo.startsWith('//') &&
        !isSettingsManagedPath(settingsReturnTo.split('?')[0])
        ? settingsReturnTo
        : lastContentLocation.current
    );
  };
  const sidebarRef = useRef<HTMLElement>(null);
  useNativeOverlayBackClaim(mobile && historyVisible, () => setHistoryOpen(false));
  useEffect(() => {
    if (!mobile || !historyVisible) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sidebarRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [mobile, historyVisible]);
  // The route-level hardware BACK claim (native carrier only; asked only
  // when NO overlay is open — the shared Drawer/Modal claims outrank it).
  // Refusal by the existing draft/document guard authority CONSUMES the
  // press; an owned route back pops the EXISTING router exactly once (the
  // answer comes from the router's own history index — never a second stack
  // or a window.history.back double pop); only "no owned back and nothing
  // refused" reports unconsumed so the native side may run the platform
  // default back.
  useNativeRouteBackClaim(() => {
    if (navigationGuard.current && !navigationGuard.current()) return true;
    if (routeBackRefusal && !routeBackRefusal()) return true;
    if (hasOwnedRouteBack()) {
      navigate(-1);
      return true;
    }
    return false;
  });
  useEffect(() => {
    setHistoryOpen(!mobile);
  }, [mobile]);
  useEffect(() => {
    if (mobile) setHistoryOpen(false);
  }, [location.pathname, location.search, mobile]);
  useEffect(() => {
    if (!mobile || !historyOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHistoryOpen(false);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [mobile, historyOpen]);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [displayMode, setDisplayMode] = useState<ProjectDisplayMode>('project');
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);
  const identity = `${user?.tenantId}:${user?.id}`;
  const [loadedIdentity, setLoadedIdentity] = useState(identity);
  useEffect(() => {
    setSessions([]);
    setError(undefined);
    setSearchOpen(false);
  }, [identity]);

  useEffect(() => {
    let cancelled = false;
    if (status !== 'authenticated') return;
    setLoading(true);
    setError(undefined);
    void (async () => {
      try {
        const page = await listSessions({ limit: 50 });
        if (!cancelled) {
          setSessions(page.sessions);
          setCursor(page.nextCursor);
          setLoadedIdentity(identity);
        }
      } catch {
        if (!cancelled) setError(interfaceCopy('历史记录读取失败'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId, identity, status, reload]);
  useEffect(() => {
    const changed = () => setReload((value) => value + 1);
    window.addEventListener('keeco-projects-changed', changed);
    window.addEventListener('keeco-session-metadata-changed', changed);
    const resumed = () => {
      if (status === 'authenticated' && document.visibilityState !== 'hidden') changed();
    };
    window.addEventListener('focus', resumed);
    document.addEventListener('visibilitychange', resumed);
    return () => {
      window.removeEventListener('keeco-projects-changed', changed);
      window.removeEventListener('keeco-session-metadata-changed', changed);
      window.removeEventListener('focus', resumed);
      document.removeEventListener('visibilitychange', resumed);
    };
  }, [status]);
  const awaitingTitle = sessions.some(
    (entry) => entry.title === '新的会话' && entry.id !== activeSession?.id
  );
  useEffect(() => {
    if (status !== 'authenticated' || !(historyVisible || mobileHome) || !awaitingTitle) return;
    // The mounted session reports title changes from its durable stream.
    // Reconcile only placeholders whose page has released that stream.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') setReload((value) => value + 1);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [status, historyVisible, mobileHome, awaitingTitle, identity]);
  async function loadMore() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(undefined);
    try {
      const page = await listSessions({ limit: 50, cursor });
      setSessions((current) => [
        ...current,
        ...page.sessions.filter((row) => !current.some((item) => item.id === row.id))
      ]);
      setCursor(page.nextCursor);
    } catch {
      setError(interfaceCopy('历史记录读取失败'));
    } finally {
      setLoading(false);
    }
  }
  const visible = useMemo(
    () =>
      loadedIdentity === identity
        ? sessions.filter(
            (entry) => !entry.personalCompanion && (displayMode === 'recent' || !entry.projectId)
          )
        : [],
    [sessions, identity, loadedIdentity, displayMode]
  );
  const groups = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const week = new Date(today);
    week.setDate(week.getDate() - 7);
    const values = new Map<string, SessionSummary[]>();
    for (const entry of visible) {
      const time = new Date(entry.updatedAt);
      const label =
        time >= today
          ? interfaceCopy('今天')
          : time >= yesterday
            ? interfaceCopy('昨天')
            : time >= week
              ? interfaceCopy('近 7 天')
              : interfaceCopy('更早');
      values.set(label, [...(values.get(label) ?? []), entry]);
    }
    return [...values.entries()];
  }, [visible, interfaceLanguage]);

  const context = useMemo<SessionLayoutContext>(
    () => ({
      setProjectFilesOpener,
      openProjectFiles: (id, name) => {
        projectFilesOpener.current?.(id, name);
        if (mobile) setHistoryOpen(false);
      },
      refreshHistory: () => setReload((value) => value + 1),
      setDraftNavigationGuard,
      reportActiveSession,
      historyOpen: historyVisible,
      toggleHistory: () => setHistoryOpen((value) => !value),
      beforeNavigate: () => {
        if (navigationGuard.current && !navigationGuard.current()) return false;
        if (mobile) setHistoryOpen(false);
        return true;
      }
    }),
    [historyVisible, setDraftNavigationGuard, mobile, setProjectFilesOpener]
  );

  // One history definition, presented in the desktop sidebar or the mobile home.
  // Other mobile pages expose it inside the push navigation.
  const historyContent = (
    <div className="sess-history-content">
      {status === 'authenticated' && (
        <RemoteSessionNavigation
          identity={identity}
          refresh={reload}
          beforeNavigate={() => navigationGuard.current?.() ?? true}
        />
      )}
      <div className="sess-history-tools">
        <SidebarLink
          kind="shortcut"
          to={navigation ? '/' : '/session'}
          state={navigation ? { newConversation: true } : undefined}
          className="sess-new-session"
          onClick={() => {
            if (mobile) setHistoryOpen(false);
          }}
        >
          <Plus size={15} />
          {interfaceCopy('新会话')}
        </SidebarLink>
        {(!navigation || mobile) && (
          <SidebarIconButton
            htmlType="button"
            className="sess-icon-button"
            aria-label={interfaceCopy('搜索会话')}
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(true)}
          >
            <Search size={16} aria-hidden />
          </SidebarIconButton>
        )}
        <SidebarIconButton
          htmlType="button"
          className="sess-icon-button"
          aria-label={interfaceCopy('收起会话历史')}
          onClick={() => setHistoryOpen(false)}
        >
          <PanelLeft size={16} />
        </SidebarIconButton>
      </div>
      {companionAvailable && (!mobile || !navigation) && (
        <SidebarLink
          kind="shortcut"
          to="/session/companion"
          className="sess-new-session sess-companion-session"
          aria-current={
            activeId === 'companion' ||
            sessions.some((entry) => entry.personalCompanion && entry.id === activeId)
              ? 'page'
              : undefined
          }
          onClick={() => {
            if (mobile) setHistoryOpen(false);
          }}
        >
          <Heart size={15} aria-hidden />
          {interfaceCopy('考拉')}
        </SidebarLink>
      )}
      <MeetingAgendaNavigation />
      <div className="sess-history-scroll">
        {status === 'authenticated' ? (
          <PinnedSessions
            heading={mobile ? interfaceCopy('置顶') : undefined}
            key={`pins:${identity}`}
            activeId={activeId}
            reload={reload}
            search=""
            onOpen={() => {
              if (mobile) setHistoryOpen(false);
            }}
          />
        ) : null}
        {status === 'authenticated' ? (
          <ProjectNavigation
            key={identity}
            compactEmpty={Boolean(navigation)}
            onSearch={navigation && !mobile ? () => setSearchOpen(true) : undefined}
            activeId={activeId}
            activeProjectId={
              activeSession?.id === activeId
                ? activeSession.projectId
                : sessions.find((session) => session.id === activeId)?.projectId
            }
            knownSessions={sessions}
            reload={reload}
            onModeChange={setDisplayMode}
            beforeNavigate={() => navigationGuard.current?.() ?? true}
            onOpen={() => {
              if (mobile) setHistoryOpen(false);
            }}
          />
        ) : null}
        {loading && !sessions.length ? (
          <p className="sess-muted" role="status">
            {interfaceCopy('读取中…')}
          </p>
        ) : null}
        {error ? (
          <p className="sess-muted" role="alert">
            {error}
            <ControlButton
              htmlType="button"
              className="sess-text-button"
              onClick={() => setReload((value) => value + 1)}
            >
              {interfaceCopy('重试')}
            </ControlButton>
          </p>
        ) : null}
        {(!navigation || visible.length > 0) && (
          <div className="sess-project-heading">
            <h2>
              <SidebarSectionButton
                htmlType="button"
                className="sess-section-toggle"
                aria-expanded={!historyCollapsed}
                aria-controls="session-history-list"
                onClick={() => setHistoryCollapsed((value) => !value)}
              >
                {displayMode === 'recent' ? interfaceCopy('最近会话') : interfaceCopy('未归入项目')}
                {historyCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </SidebarSectionButton>
            </h2>
          </div>
        )}
        <div id="session-history-list" hidden={historyCollapsed}>
          {groups.map(([label, entries]) => (
            <section className="sess-history-group" key={label}>
              <h2>{label}</h2>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <SessionProjectMenu session={entry}>
                      <SidebarLink
                        draggable={false}
                        to={`/session/${encodeURIComponent(entry.id)}`}
                        className="sess-history-entry"
                        aria-current={entry.id === activeId ? 'page' : undefined}
                        title={entry.title || interfaceCopy('未命名会话')}
                        onClick={() => {
                          if (mobile) setHistoryOpen(false);
                        }}
                      >
                        <NativeAgentBadge iconOnly source={entry.externalAgent} />
                        <span>{entry.title || interfaceCopy('未命名会话')}</span>
                        {entry.lifecycle === 'archived' ? (
                          <small>{interfaceCopy('归档')}</small>
                        ) : null}
                      </SidebarLink>
                    </SessionProjectMenu>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {cursor ? (
            <ControlButton
              htmlType="button"
              className="sess-text-button"
              disabled={loading}
              onClick={() => void loadMore()}
            >
              {loading ? interfaceCopy('读取中…') : interfaceCopy('显示更多会话')}
            </ControlButton>
          ) : null}
          {!navigation && !loading && !error && !visible.length ? (
            <p className="sess-muted">
              {displayMode === 'recent'
                ? interfaceCopy('暂无会话')
                : interfaceCopy('暂无未归入项目的会话')}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <SharedSessionLayout.Provider
      value={{
        ...context,
        mobileHistory: mobileHome ? historyContent : undefined,
        recentHistory: {
          sessions: loadedIdentity === identity ? sessions : [],
          loading: loading || (status === 'authenticated' && loadedIdentity !== identity && !error),
          error
        },
        mobileSidebarHistory: mobile ? historyContent : undefined
      }}
    >
      <div
        className={`sess-root${navigation ? ' unified-workspace' : ''}`}
        data-history-open={historyVisible}
        onClickCapture={(event) => {
          const anchor = (event.target as Element).closest('a');
          if (
            (anchor?.getAttribute('href')?.startsWith('/session') ||
              anchor?.classList.contains('sess-new-session')) &&
            !(mobile && anchor?.hasAttribute('aria-expanded')) &&
            navigationGuard.current &&
            !navigationGuard.current()
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {!mobile && navigation}
        {mobile ? (
          <aside
            ref={sidebarRef}
            className="workspace-mobile-sidebar"
            aria-label={interfaceCopy('主导航')}
            inert={!historyVisible}
            aria-hidden={!historyVisible}
          >
            {navigation}
            {!navigation && (
              <nav
                className="sess-history sess-history-sheet"
                aria-label={interfaceCopy('会话历史')}
              >
                {historyContent}
              </nav>
            )}
          </aside>
        ) : (
          <nav
            className="sess-history"
            aria-label={interfaceCopy('会话历史')}
            hidden={!historyVisible}
          >
            {historyContent}
          </nav>
        )}
        <WorkspaceSearch
          open={historyAvailable && searchOpen}
          signedIn={status === 'authenticated'}
          initialCategory="sessions"
          onClose={() => setSearchOpen(false)}
          onLogin={() => {
            setSearchOpen(false);
            requestLogin('manual');
          }}
          beforeNavigate={() => {
            if (navigationGuard.current && !navigationGuard.current()) return false;
            if (mobile) setHistoryOpen(false);
            return true;
          }}
        />
        <main
          key={identity}
          className="sess-main"
          inert={mobile && historyVisible ? true : undefined}
        >
          {mobile && navigation && !mobileHome && (
            <header className="mobile-page-header">
              <button
                type="button"
                aria-label={interfaceCopy(settingsDetail ? '返回设置' : '展开导航')}
                className={settingsDetail ? undefined : 'mobile-navigation-trigger'}
                aria-expanded={settingsDetail ? undefined : historyVisible}
                onClick={() => {
                  if (!settingsDetail) context.toggleHistory();
                  else if (context.beforeNavigate?.())
                    navigate('/settings', { state: location.state });
                }}
              >
                {settingsDetail ? (
                  <ChevronRight size={22} style={{ transform: 'rotate(180deg)' }} />
                ) : (
                  <NavigationMenuIcon />
                )}
              </button>
              <h1>
                {settingsSurface
                  ? settingsPageTitle(location.pathname, location.search, location.hash)
                  : 'KeeCo'}
              </h1>
              <button
                type="button"
                aria-label={interfaceCopy(settingsSurface ? '关闭设置' : '返回首页')}
                onClick={() => {
                  if (settingsSurface) {
                    closeSettings();
                    return;
                  }
                  if (context.beforeNavigate?.()) navigate('/');
                }}
              >
                <X size={22} />
              </button>
            </header>
          )}
          {children ?? <Outlet context={context} />}
        </main>
        {mobile && historyVisible && (
          <button
            className="mobile-navigation-dismiss"
            aria-label={interfaceCopy('收起导航')}
            onClick={() => setHistoryOpen(false)}
          />
        )}
      </div>
    </SharedSessionLayout.Provider>
  );
}
