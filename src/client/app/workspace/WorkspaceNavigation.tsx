import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, type Location } from 'react-router-dom';
import {
  Bell,
  Brain,
  CalendarClock,
  Folder,
  House,
  LayoutGrid,
  PanelLeft,
  Search,
  Settings2,
  UserRound
} from 'lucide-react';
import { Button } from '@keeco/components/basic';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import logoMark from '../../shared/assets/logo-mark.png';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useSharedSessionLayout } from '../session/SessionLayout';

const entries = [
  {
    key: 'home',
    label: '此刻',
    title: '此刻',
    href: '/',
    Icon: House,
    matches: (path: string) => path === '/' || path === '/desktop'
  },
  {
    key: 'resources',
    label: '资料',
    title: '资料：文件与资料、知识库、收藏夹',
    href: '/files',
    Icon: Folder,
    matches: (path: string) => /^\/(files|knowledge|highlights)(\/|$)/.test(path)
  },
  {
    key: 'memory',
    label: '记忆',
    title: '记忆',
    href: '/memory/personal',
    Icon: Brain,
    matches: (path: string) => path.startsWith('/memory')
  },
  {
    key: 'automation',
    label: '自动化',
    title: '自动化任务',
    href: '/automations',
    Icon: CalendarClock,
    matches: (path: string) => path.startsWith('/automations')
  },
  {
    key: 'applications',
    label: '应用',
    title: '全部应用',
    href: '/applications',
    Icon: LayoutGrid,
    matches: (path: string) =>
      /^\/(applications|market|workspace|matter|matters|tenant|center)(\/|$)/.test(path)
  }
];

export function WorkspaceNavigation({
  surfaces,
  homeActive
}: {
  surfaces: { id: string; location: Location }[];
  homeActive: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const history = useSharedSessionLayout();
  const [searchOpen, setSearchOpen] = useState(false);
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
      <nav className="workspace-rail" aria-label="主导航">
        <Link to="/" className="workspace-rail-brand" aria-label="KeeCo 首页">
          <img src={logoMark} alt="" />
        </Link>
        <div className="workspace-rail-primary">
          {entries.map(({ key, label, title, href, Icon, matches }) => {
            const retained =
              key === 'home' || key === 'applications'
                ? undefined
                : [...surfaces].reverse().find((item) => matches(item.location.pathname));
            const active = key === 'home' ? homeActive : matches(location.pathname);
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
          {homeActive && !history?.historyOpen && (
            <Button
              type="text"
              aria-label="展开会话侧栏"
              aria-expanded={false}
              onClick={history?.toggleHistory}
            >
              <PanelLeft size={21} aria-hidden />
              <span>会话</span>
            </Button>
          )}
        </div>
        <div className="workspace-rail-utilities">
          <Button type="text" aria-label="搜索全部内容" onClick={() => setSearchOpen(true)}>
            <Search size={20} aria-hidden />
            <span>搜索</span>
          </Button>
          <Link
            to="/notifications"
            aria-label="通知中心"
            aria-current={location.pathname === '/notifications' ? 'page' : undefined}
          >
            <Bell size={20} aria-hidden />
            <span>通知</span>
          </Link>
          <Link
            to="/settings"
            aria-label="系统设置"
            aria-current={location.pathname === '/settings' ? 'page' : undefined}
          >
            <Settings2 size={20} aria-hidden />
            <span>设置</span>
          </Link>
          {status === 'authenticated' ? (
            <Link
              to="/profile"
              aria-label="个人中心"
              aria-current={location.pathname.startsWith('/profile') ? 'page' : undefined}
            >
              <UserRound size={21} aria-hidden />
              <span>我的</span>
            </Link>
          ) : (
            <Button type="text" aria-label="登录 KeeCo" onClick={() => requestLogin('manual')}>
              <UserRound size={21} aria-hidden />
              <span>登录</span>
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
        onAsk={(text) => {
          if (history?.beforeNavigate && !history.beforeNavigate()) return;
          setSearchOpen(false);
          navigate('/session', { state: { launchPrompt: text } });
        }}
      />
    </>
  );
}
