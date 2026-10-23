import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, type Location } from 'react-router-dom';
import {
  Bell,
  Bot,
  Boxes,
  Brain,
  CalendarClock,
  Folder,
  MessageSquare,
  MoreHorizontal,
  PanelLeft,
  Puzzle,
  Search,
  Settings2,
  Shield,
  Sparkles,
  UserRound,
  Workflow
} from 'lucide-react';
import { Button, Popover } from '@keeco/components/basic';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import logoMark from '../../shared/assets/logo-mark.png';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { DesktopUpdateButton } from '../components/DesktopUpdateButton';

const entries = [
  {
    key: 'home',
    get label() {
      return interfaceCopy('会话');
    },
    get title() {
      return interfaceCopy('会话');
    },
    href: '/',
    Icon: MessageSquare,
    matches: (path: string, search: string) =>
      ((path === '/' || path === '/desktop') && !new URLSearchParams(search).has('purpose')) ||
      /^\/session(\/|$)/.test(path)
  },
  {
    key: 'resources',
    get label() {
      return interfaceCopy('资料');
    },
    get title() {
      return interfaceCopy('文件与资料');
    },
    href: '/files',
    Icon: Folder,
    matches: (path: string) => /^\/(files|highlights)(\/|$)/.test(path)
  },
  {
    key: 'memory',
    get label() {
      return interfaceCopy('记忆');
    },
    get title() {
      return interfaceCopy('记忆');
    },
    href: '/memory/personal',
    Icon: Brain,
    matches: (path: string) => path.startsWith('/memory')
  },
  {
    key: 'agents',
    get label() {
      return interfaceCopy('智能体');
    },
    get title() {
      return interfaceCopy('智能体中心');
    },
    href: '/market/agents',
    Icon: Bot,
    matches: (path: string) => /^\/(market\/agents?|workspace)(\/|$)/.test(path)
  },
  {
    key: 'skills',
    get label() {
      return interfaceCopy('技能');
    },
    get title() {
      return interfaceCopy('技能');
    },
    href: '/market/skills',
    Icon: Sparkles,
    matches: (path: string) => /^\/(market\/skills?|skills)(\/|$)/.test(path)
  },
  {
    key: 'plugins',
    get label() {
      return interfaceCopy('插件');
    },
    get title() {
      return interfaceCopy('插件');
    },
    href: '/market/plugins',
    Icon: Puzzle,
    matches: (path: string) => /^\/(market\/plugins?|plugins)(\/|$)/.test(path)
  },
  {
    key: 'automation',
    get label() {
      return interfaceCopy('自动化');
    },
    get title() {
      return interfaceCopy('自动化任务');
    },
    href: '/automations',
    Icon: CalendarClock,
    matches: (path: string) => path.startsWith('/automations')
  },
  {
    key: 'authorizations',
    get label() {
      return interfaceCopy('授权');
    },
    get title() {
      return interfaceCopy('能力与授权');
    },
    href: '/authorizations',
    Icon: Shield,
    matches: (path: string) => path === '/authorizations'
  }
];

const moreEntries = [
  {
    label: 'GenUI',
    href: '/market/genui',
    Icon: Sparkles,
    matches: (path: string) => /^\/market\/genui(\/|$)/.test(path)
  },
  {
    get label() {
      return interfaceCopy('模型');
    },
    href: '/market/models',
    Icon: Boxes,
    matches: (path: string) => /^\/(market\/models|maas)(\/|$)/.test(path)
  },
  {
    get label() {
      return interfaceCopy('工作流');
    },
    href: '/market/workflows',
    Icon: Workflow,
    matches: (path: string) => /^\/market\/workflows?(\/|$)/.test(path)
  }
];

export function WorkspaceNavigation({
  surfaces,
  homeActive
}: {
  surfaces: { id: string; location: Location }[];
  homeActive: boolean;
}) {
  useInterfaceLanguage();
  const location = useLocation();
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
  const moreActive = moreEntries.some((item) => item.matches(location.pathname));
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
                    aria-current={matches(location.pathname) ? 'page' : undefined}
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
