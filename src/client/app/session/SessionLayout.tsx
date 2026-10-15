import {
  SidebarLink,
  SidebarIconButton,
  SidebarSectionButton
} from '@keeco/components/advanced/SidebarNavigation';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
/**
 * 统一 Session — layout shell (US10): history sidebar + the session surface.
 * Top-level routes /session and /session/:sessionId render here, inside the
 * existing desktop window workspace. The sidebar lists unified sessions only — the
 * History comes from the same Session authority as the conversation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ChevronDown, ChevronRight, Heart, PanelLeft, Plus, Search } from 'lucide-react';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { listSessions } from './sessionApi';
import { ProjectNavigation, type ProjectDisplayMode } from './ProjectNavigation';
import './session.css';
import type { SessionSummary } from './types';
import { SessionProjectMenu } from './SessionProjectMenu';
import { PinnedSessions } from './PinnedSessions';

export interface SessionLayoutContext {
  toggleHistory: () => void;
  historyOpen: boolean;
  refreshHistory: () => void;
  setDraftNavigationGuard?: (guard: (() => boolean) | undefined) => void;
  reportActiveSession?: (session: { id: string; projectId?: string | null } | null) => void;
}

export default function SessionLayout() {
  const location = useLocation();
  const navigationGuard = useRef<(() => boolean) | undefined>(undefined);
  const setDraftNavigationGuard = useCallback((guard: (() => boolean) | undefined) => {
    navigationGuard.current = guard;
  }, []);
  const { style, compact } = useDesktopStyle();
  const mobile = compact || style === 'ios' || style === 'android';
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const [searchOpen, setSearchOpen] = useState(false);
  const desktopWindow = useDesktopWindow();
  useEffect(() => {
    if (desktopWindow?.foreground === false) return;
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
    document.addEventListener('keydown', shortcut, true);
    return () => document.removeEventListener('keydown', shortcut, true);
  }, [desktopWindow?.foreground]);
  const activeId = location.pathname.startsWith('/session/')
    ? location.pathname.split('/')[2]
    : location.pathname === '/office'
      ? new URLSearchParams(location.search).get('sessionId')
      : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, reportActiveSession] = useState<{
    id: string;
    projectId?: string | null;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(() => !mobile && location.pathname !== '/office');
  useEffect(() => {
    if (mobile) setHistoryOpen(false);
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
        if (!cancelled) setError('历史记录读取失败');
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
    return () => window.removeEventListener('keeco-projects-changed', changed);
  }, []);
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
      setError('历史记录读取失败');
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
        time >= today ? '今天' : time >= yesterday ? '昨天' : time >= week ? '近 7 天' : '更早';
      values.set(label, [...(values.get(label) ?? []), entry]);
    }
    return [...values.entries()];
  }, [visible]);

  return (
    <div
      className="sess-root"
      data-history-open={historyOpen}
      onClickCapture={(event) => {
        const anchor = (event.target as Element).closest('a');
        if (
          anchor?.getAttribute('href')?.startsWith('/session') &&
          navigationGuard.current &&
          !navigationGuard.current()
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {mobile && historyOpen && (
        <ControlButton
          className="sess-history-dismiss"
          aria-label="关闭会话历史"
          onClick={() => setHistoryOpen(false)}
        />
      )}
      <nav className="sess-history" aria-label="会话历史" hidden={!historyOpen}>
        <div className="sess-history-tools">
          <SidebarLink
            kind="shortcut"
            to="/session"
            className="sess-new-session"
            onClick={() => {
              if (mobile) setHistoryOpen(false);
            }}
          >
            <Plus size={15} />
            新会话
          </SidebarLink>
          <SidebarIconButton
            htmlType="button"
            className="sess-icon-button"
            aria-label="搜索会话"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(true)}
          >
            <Search size={16} aria-hidden />
          </SidebarIconButton>
          <SidebarIconButton
            htmlType="button"
            className="sess-icon-button"
            aria-label="收起会话历史"
            onClick={() => setHistoryOpen(false)}
          >
            <PanelLeft size={16} />
          </SidebarIconButton>
        </div>
        <SidebarLink
          kind="shortcut"
          to="/session/heart-to-heart"
          className="sess-new-session sess-companion-session"
          aria-current={
            activeId === 'heart-to-heart' ||
            sessions.some((entry) => entry.personalCompanion && entry.id === activeId)
              ? 'page'
              : undefined
          }
          onClick={() => {
            if (mobile) setHistoryOpen(false);
          }}
        >
          <Heart size={15} aria-hidden />
          交心
        </SidebarLink>
        <div className="sess-history-scroll">
          {status === 'authenticated' ? (
            <PinnedSessions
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
              读取中…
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
                重试
              </ControlButton>
            </p>
          ) : null}
          <div className="sess-project-heading">
            <h2>
              <SidebarSectionButton
                htmlType="button"
                className="sess-section-toggle"
                aria-expanded={!historyCollapsed}
                aria-controls="session-history-list"
                onClick={() => setHistoryCollapsed((value) => !value)}
              >
                {displayMode === 'recent' ? '最近会话' : '未归入项目'}
                {historyCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </SidebarSectionButton>
            </h2>
          </div>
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
                          title={entry.title || '未命名会话'}
                          onClick={() => {
                            if (mobile) setHistoryOpen(false);
                          }}
                        >
                          <span>{entry.title || '未命名会话'}</span>
                          {entry.lifecycle === 'archived' ? <small>归档</small> : null}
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
                {loading ? '读取中…' : '显示更多会话'}
              </ControlButton>
            ) : null}
            {!loading && !error && !visible.length ? (
              <p className="sess-muted">
                {displayMode === 'recent' ? '暂无会话' : '暂无未归入项目的会话'}
              </p>
            ) : null}
          </div>
        </div>
      </nav>
      <WorkspaceSearch
        open={searchOpen}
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
      <main key={identity} className="sess-main" inert={mobile && historyOpen ? true : undefined}>
        <Outlet
          context={
            {
              refreshHistory: () => setReload((value) => value + 1),
              setDraftNavigationGuard,
              reportActiveSession,
              historyOpen,
              toggleHistory: () => setHistoryOpen((value) => !value)
            } satisfies SessionLayoutContext
          }
        />
      </main>
    </div>
  );
}
