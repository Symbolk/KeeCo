/**
 * 统一 Session — layout shell (US10): history sidebar + the session surface.
 * Top-level routes /session and /session/:sessionId render here, inside the
 * existing desktop window workspace. The sidebar lists unified sessions only — the
 * History comes from the same Session authority as the conversation.
 */

import { useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { MessageSquare, PanelLeft, Plus, Search } from 'lucide-react';
import { useAuth } from '@tlaic/shared/auth';
import { useDesktopStyle } from '../../shared/systemAppearance/preferences';
import { listSessions } from './sessionApi';
import { ProjectNavigation } from './ProjectViews';
import './session.css';
import type { SessionSummary } from './types';

export interface SessionLayoutContext {
  toggleHistory: () => void;
  historyOpen: boolean;
  refreshHistory: () => void;
}

export default function SessionLayout() {
  const location = useLocation();
  const { style, compact } = useDesktopStyle();
  const mobile = compact || style === 'ios' || style === 'android';
  const { user, status } = useAuth();
  const activeId = location.pathname.startsWith('/session/')
    ? location.pathname.split('/')[2]
    : null;
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(() => !mobile);
  useEffect(() => {
    setHistoryOpen(!mobile);
  }, [mobile]);
  useEffect(() => {
    if (mobile) setHistoryOpen(false);
  }, [location.pathname, mobile]);
  useEffect(() => {
    if (!mobile || !historyOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHistoryOpen(false);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [mobile, historyOpen]);
  const [search, setSearch] = useState('');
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
  const visible = useMemo(
    () =>
      loadedIdentity === identity
        ? sessions.filter((entry) =>
            entry.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
          )
        : [],
    [sessions, search, identity, loadedIdentity]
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
    <div className="sess-root" data-history-open={historyOpen}>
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
            <ProjectNavigation
              key={identity}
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
          {groups.map(([label, entries]) => (
            <section className="sess-history-group" key={label}>
              <h2>{label}</h2>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <Link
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
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!loading && !error && !visible.length ? (
            <p className="sess-muted">{search ? '没有匹配的会话' : '暂无会话记录'}</p>
          ) : null}
        </div>
      </nav>
      <main key={identity} className="sess-main" inert={mobile && historyOpen ? true : undefined}>
        <Outlet
          context={
            {
              refreshHistory: () => setReload((value) => value + 1),
              historyOpen,
              toggleHistory: () => setHistoryOpen((value) => !value)
            } satisfies SessionLayoutContext
          }
        />
      </main>
    </div>
  );
}
