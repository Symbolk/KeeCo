import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, type Location } from 'react-router-dom';
import { Bell, MoreHorizontal, PanelLeft, Search, Settings2, UserRound } from 'lucide-react';
// (Entry definitions live in ./workspaceNavEntries, shared with the phone bar.)
import { Button, Popover } from '@keeco/components/basic';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import logoMark from '../../shared/assets/logo-mark.png';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { DesktopUpdateButton } from '../components/DesktopUpdateButton';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { WorkspaceMobileNav } from './WorkspaceMobileNav';
import {
  workspaceNavEntries as entries,
  workspaceNavMoreEntries as moreEntries
} from './workspaceNavEntries';

export function WorkspaceNavigation({
  surfaces,
  homeActive,
  activateApplication
}: {
  surfaces: { id: string; location: Location }[];
  homeActive: boolean;
  activateApplication: (id: string, fallback: string) => void;
}) {
  useInterfaceLanguage();
  const location = useLocation();
  const mobile = useCompactViewport();
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const history = useSharedSessionLayout();
  const canToggleHistory = homeActive && history;
  const historyToggleLabel = history?.historyOpen
    ? interfaceCopy('收起会话侧栏')
    : interfaceCopy('展开会话侧栏');
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const moreMenu = useRef<HTMLDivElement>(null);
  const focusMoreMenu = useRef(false);
  const moreMenuId = useId();
  const moreActive = moreEntries.some((item) => item.matches(location.pathname, location.search));
  useEffect(() => setMoreOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (!moreOpen || !focusMoreMenu.current) return;
    focusMoreMenu.current = false;
    const timer = window.setTimeout(() => moreMenu.current?.querySelector('a')?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [moreOpen]);
  useEffect(() => {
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
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  if (mobile)
    return (
      <>
        {/* The phone replaces the left rail with the bottom bar; the same
            session history panel, retained surfaces and activation authority
            stay in charge. */}
        <WorkspaceMobileNav surfaces={surfaces} activateApplication={activateApplication} />
        <WorkspaceSearch
          open={searchOpen}
          signedIn={status === 'authenticated'}
          onClose={() => setSearchOpen(false)}
          beforeNavigate={history?.beforeNavigate}
          onLogin={() => {
            setSearchOpen(false);
            requestLogin('manual');
          }}
        />
      </>
    );

  return (
    <>
      <nav className="workspace-rail" aria-label={interfaceCopy('主导航')}>
        <Link
          to="/"
          className="workspace-rail-brand"
          aria-label={canToggleHistory ? historyToggleLabel : interfaceCopy('KeeCo 首页')}
          title={canToggleHistory ? historyToggleLabel : interfaceCopy('KeeCo 首页')}
          aria-expanded={canToggleHistory ? canToggleHistory.historyOpen : undefined}
          onClick={(event) => {
            if (!canToggleHistory) return;
            event.preventDefault();
            canToggleHistory.toggleHistory();
          }}
        >
          <img src={logoMark} alt="" />
        </Link>
        <div className="workspace-rail-primary">
          {entries.map(({ key, label, title, href, Icon, matches }) => {
            const retained =
              key === 'home'
                ? undefined
                : [...surfaces]
                    .reverse()
                    .find((item) => matches(item.location.pathname, item.location.search));
            const active = matches(location.pathname, location.search);
            return (
              <Link
                key={key}
                to={retained?.location ?? href}
                state={retained?.location.state}
                title={title}
                aria-label={title}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={22} aria-hidden />
                <span>{label}</span>
              </Link>
            );
          })}
          <Popover
            open={moreOpen}
            onOpenChange={setMoreOpen}
            trigger={['hover', 'click']}
            placement="rightTop"
            arrow={false}
            mouseEnterDelay={0.1}
            mouseLeaveDelay={0.15}
            content={
              <div
                ref={moreMenu}
                id={moreMenuId}
                className="workspace-rail-more-menu"
                role="menu"
                aria-label={interfaceCopy('更多功能')}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setMoreOpen(false);
                    moreButton.current?.focus();
                  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const links = Array.from(event.currentTarget.querySelectorAll('a'));
                    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
                    const next =
                      (index + (event.key === 'ArrowDown' ? 1 : links.length - 1)) % links.length;
                    links[next]?.focus();
                  }
                }}
              >
                {moreEntries.map(({ label, href, Icon, matches }) => (
                  <Link
                    key={href}
                    to={href}
                    role="menuitem"
                    aria-current={matches(location.pathname, location.search) ? 'page' : undefined}
                    onClick={() => setMoreOpen(false)}
                  >
                    <Icon size={18} aria-hidden />
                    <span>{label}</span>
                  </Link>
                ))}
              </div>
            }
          >
            <Button
              ref={moreButton}
              type="text"
              className={moreActive ? 'workspace-rail-more is-active' : 'workspace-rail-more'}
              aria-label={interfaceCopy('更多')}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-controls={moreOpen ? moreMenuId : undefined}
              onKeyDown={(event) => {
                if (['ArrowRight', 'ArrowDown', 'Enter', ' '].includes(event.key)) {
                  event.preventDefault();
                  focusMoreMenu.current = true;
                  setMoreOpen(true);
                } else if (event.key === 'Escape') setMoreOpen(false);
              }}
            >
              <MoreHorizontal size={22} aria-hidden />
              <span>{interfaceCopy('更多')}</span>
            </Button>
          </Popover>
          {homeActive && !history?.historyOpen && (
            <Button
              type="text"
              aria-label={interfaceCopy('展开会话侧栏')}
              aria-expanded={false}
              onClick={history?.toggleHistory}
            >
              <PanelLeft size={21} aria-hidden />
              <span>{interfaceCopy('历史')}</span>
            </Button>
          )}
        </div>
        <div className="workspace-rail-utilities">
          <DesktopUpdateButton />
          <Button
            type="text"
            aria-label={interfaceCopy('搜索全部内容')}
            onClick={() => setSearchOpen(true)}
          >
            <Search size={20} aria-hidden />
            <span>{interfaceCopy('搜索')}</span>
          </Button>
          <Link
            to="/notifications"
            data-control="notifications"
            aria-label={interfaceCopy('通知中心')}
            aria-current={location.pathname === '/notifications' ? 'page' : undefined}
          >
            <Bell size={20} aria-hidden />
            <span>{interfaceCopy('通知')}</span>
          </Link>
          <Link
            to="/settings"
            aria-label={interfaceCopy('系统设置')}
            aria-current={location.pathname === '/settings' ? 'page' : undefined}
          >
            <Settings2 size={20} aria-hidden />
            <span>{interfaceCopy('设置')}</span>
          </Link>
          {status === 'authenticated' ? (
            <Link
              to="/profile"
              aria-label={interfaceCopy('个人中心')}
              aria-current={location.pathname.startsWith('/profile') ? 'page' : undefined}
            >
              <UserRound size={21} aria-hidden />
              <span>{interfaceCopy('我的')}</span>
            </Link>
          ) : (
            <Button
              type="text"
              aria-label={interfaceCopy('登录 KeeCo')}
              onClick={() => requestLogin('manual')}
            >
              <UserRound size={21} aria-hidden />
              <span>{interfaceCopy('登录')}</span>
            </Button>
          )}
        </div>
      </nav>
      <WorkspaceSearch
        open={searchOpen}
        signedIn={status === 'authenticated'}
        onClose={() => setSearchOpen(false)}
        beforeNavigate={history?.beforeNavigate}
        onLogin={() => {
          setSearchOpen(false);
          requestLogin('manual');
        }}
      />
    </>
  );
}
