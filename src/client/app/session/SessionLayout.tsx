/**
 * 统一 Session — layout shell (US10): history sidebar + the session surface.
 * Top-level routes /session and /session/:sessionId render here, inside the
 * existing desktop window workspace. The sidebar lists unified sessions only — the
 * History comes from the same Session authority as the conversation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { MessageSquare, PanelLeft, Plus, Search } from 'lucide-react';
import { useAuth } from '@tlaic/shared/auth';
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
  const activeId = location.pathname.startsWith('/session/')
    ? location.pathname.split('/')[2]
    : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, reportActiveSession] = useState<{
    id: string;
    projectId?: string | null;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(() => !mobile);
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
  const [search, setSearch] = useState('');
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
    setSearch('');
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
            (entry) =>
              (displayMode === 'recent' || !!search || !entry.projectId) &&
              entry.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
          )
        : [],
    [sessions, search, identity, loadedIdentity, displayMode]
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
        <button
          className="sess-history-dismiss"
          aria-label="关闭会话历史"
          onClick={() => setHistoryOpen(false)}
        />
      )}
      <nav className="sess-history" aria-label="会话历史" hidden={!historyOpen}>
        <div className="sess-history-tools">
          <label className="sess-history-search">
            <Search size={14} aria-hidden />
            <input
              aria-label="搜索会话历史"
              placeholder="搜索会话"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="sess-icon-button"
            aria-label="收起会话历史"
            onClick={() => setHistoryOpen(false)}
          >
            <PanelLeft size={16} />
          </button>
        </div>
        <Link
          to="/session"
          className="sess-new-session"
          onClick={() => {
            if (mobile) setHistoryOpen(false);
          }}
        >
          <Plus size={15} />
          新会话
        </Link>
        <div className="sess-history-scroll">
          {status === 'authenticated' ? (
            <PinnedSessions
              key={`pins:${identity}`}
              activeId={activeId}
              reload={reload}
              search={search}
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
              search={search}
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
              <button
                type="button"
                className="sess-text-button"
                onClick={() => setReload((value) => value + 1)}
              >
                重试
              </button>
            </p>
          ) : null}
          {groups.length ? (
            <div className="sess-project-heading">
              <h2>
                {search ? '会话搜索结果' : displayMode === 'recent' ? '最近会话' : '未归入项目'}
              </h2>
            </div>
          ) : null}
          {groups.map(([label, entries]) => (
            <section className="sess-history-group" key={label}>
              <h2>{label}</h2>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <SessionProjectMenu session={entry}>
                      <Link
                        draggable={false}
                        to={`/session/${encodeURIComponent(entry.id)}`}
                        className="sess-history-entry"
                        aria-current={entry.id === activeId ? 'page' : undefined}
                        title={entry.title || '未命名会话'}
                        onClick={() => {
                          if (mobile) setHistoryOpen(false);
                        }}
                      >
                        <MessageSquare size={14} aria-hidden />
                        <span>{entry.title || '未命名会话'}</span>
                        {entry.lifecycle === 'archived' ? <small>归档</small> : null}
                      </Link>
                    </SessionProjectMenu>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {cursor ? (
            <button
              type="button"
              className="sess-text-button"
              disabled={loading}
              onClick={() => void loadMore()}
            >
              {loading ? '读取中…' : search ? '加载更多会话继续搜索' : '显示更多会话'}
            </button>
          ) : null}
          {!loading && !error && !visible.length ? (
            <p className="sess-muted">
              {search ? '当前已加载记录中没有匹配会话' : '暂无未归入项目的会话'}
            </p>
          ) : null}
        </div>
      </nav>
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
