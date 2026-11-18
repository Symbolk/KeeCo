import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useEffect, useState } from 'react';
import { Link, useLocation, type Location } from 'react-router-dom';
import { PanelLeft, Search } from 'lucide-react';
// (Entry definitions live in ./workspaceNavEntries, shared with the phone bar.)
import { SidebarLink, SidebarRailButton } from '@keeco/components/advanced/SidebarNavigation';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import logoMark from '../../shared/assets/logo-mark.png';
import { WorkspaceSearch } from '../desktop/WorkspaceSearch';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { WorkspaceAccountMenu } from './WorkspaceAccountMenu';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { WorkspaceMobileNav } from './WorkspaceMobileNav';
import { workspaceEntriesForHost } from './workspaceNavEntries';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { usePluginUpdates } from '../pages/usePluginUpdates';
import { WorkspaceCapabilityMenu } from './WorkspaceCapabilityMenu';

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
  const updates = usePluginUpdates(!mobile);
  const entries = workspaceEntriesForHost(hasMobileNativeCarrier());
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const history = useSharedSessionLayout();
  const canToggleHistory = homeActive && history;
  const historyToggleLabel = history?.historyOpen
    ? interfaceCopy('收起会话侧栏')
    : interfaceCopy('展开会话侧栏');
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
    const openSearch = () => setSearchOpen(true);
    window.addEventListener('keeco:open-search', openSearch);
    return () => {
      document.removeEventListener('keydown', shortcut);
      window.removeEventListener('keeco:open-search', openSearch);
    };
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
            if (key === 'capabilities')
              return (
                <WorkspaceCapabilityMenu
                  key={key}
                  active={active}
                  to={retained?.location ?? href}
                  state={retained?.location.state}
                  updateCount={updates.data?.packageKeys.length ?? 0}
                />
              );
            return (
              <SidebarLink
                kind="rail"
                key={key}
                to={retained?.location ?? href}
                state={retained?.location.state}
                title={title}
                aria-label={title}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={20} strokeWidth={1.75} aria-hidden />
                <span>{label}</span>
              </SidebarLink>
            );
          })}
          {homeActive && !history?.historyOpen && (
            <SidebarRailButton
              aria-label={interfaceCopy('展开会话侧栏')}
              aria-expanded={false}
              onClick={history?.toggleHistory}
            >
              <PanelLeft size={21} aria-hidden />
              <span>{interfaceCopy('历史')}</span>
            </SidebarRailButton>
          )}
        </div>
        <div className="workspace-rail-utilities">
          <SidebarRailButton
            aria-label={interfaceCopy('搜索全部内容')}
            onClick={() => setSearchOpen(true)}
          >
            <Search size={20} strokeWidth={1.75} aria-hidden />
            <span>{interfaceCopy('搜索')}</span>
          </SidebarRailButton>
          <WorkspaceAccountMenu rail />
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
