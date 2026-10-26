import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { MouseEvent } from 'react';
import { Link, useLocation, type Location } from 'react-router-dom';
import { Heart, Menu, Settings, SquarePen, LayoutGrid } from 'lucide-react';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { useAuth, useAuthChallenge } from '@keeco/shared/auth';
import { applicationForLocation } from './applications';
import { PinnedSessions } from '../session/PinnedSessions';
import { applicationCatalog } from '../../shared/applications/catalog';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { workspaceNavEntries } from './workspaceNavEntries';

/** Navigation shares the workspace's retained routes; SessionLayout owns the push motion. */
export function WorkspaceMobileNav({
  surfaces,
  activateApplication
}: {
  surfaces: { id: string; location: Location }[];
  activateApplication: (id: string, fallback: string) => void;
}) {
  useInterfaceLanguage();
  const history = useSharedSessionLayout();
  const location = useLocation();
  const { status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const native = hasMobileNativeCarrier();
  const guardLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!(history?.beforeNavigate?.() ?? true)) event.preventDefault();
  };
  const entries = workspaceNavEntries.filter((entry) =>
    (native ? ['home'] : ['home', 'resources', 'memory', 'automation']).includes(entry.key)
  );
  return (
    <div className="mobile-menu-content">
      <header className="mobile-menu-heading">
        <strong>KeeCo</strong>
        <button
          type="button"
          aria-label={interfaceCopy('收起导航')}
          onClick={history?.toggleHistory}
        >
          <Menu size={22} />
        </button>
      </header>
      <div className="mobile-menu-scroll">
        <nav className="mobile-menu-links" aria-label={interfaceCopy('应用')}>
          {entries.map(({ key, label, href, Icon, matches }) => (
            <Link
              key={key}
              to={href}
              aria-current={matches(location.pathname, location.search) ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault();
                if (!(history?.beforeNavigate?.() ?? true)) return;
                const retained = [...surfaces]
                  .reverse()
                  .find((item) => matches(item.location.pathname, item.location.search));
                activateApplication(
                  retained?.id ?? applicationForLocation({ pathname: href, search: '' }).id,
                  href
                );
              }}
            >
              <Icon size={22} aria-hidden />
              <span>{label}</span>
            </Link>
          ))}
          {!native && (
            <Link to={applicationCatalog.market.href} onClick={guardLink}>
              <LayoutGrid size={22} aria-hidden />
              <span>{interfaceCopy('应用商店')}</span>
            </Link>
          )}
          {!native && (
            <Link to="/session/companion" onClick={guardLink}>
              <Heart size={22} aria-hidden />
              <span>{interfaceCopy('知伴')}</span>
            </Link>
          )}
        </nav>
        {history?.mobileRecentSessions && (
          <div className="mobile-menu-history">
            <PinnedSessions
              activeId={null}
              reload={0}
              search=""
              heading={interfaceCopy('置顶')}
              onOpen={() => {
                if (history.historyOpen) history.toggleHistory();
              }}
            />
            {history.mobileRecentSessions.length > 0 && (
              <section aria-label={interfaceCopy('最近会话')}>
                <h2>{interfaceCopy('最近')}</h2>
                {history.mobileRecentSessions.map((entry) => (
                  <Link key={entry.id} to={`/session/${encodeURIComponent(entry.id)}`}>
                    {entry.title || interfaceCopy('未命名会话')}
                  </Link>
                ))}
              </section>
            )}
          </div>
        )}
        {history?.mobileSidebarHistory && (
          <nav className="sess-history sess-history-sheet" aria-label={interfaceCopy('会话历史')}>
            {history.mobileSidebarHistory}
          </nav>
        )}
      </div>
      <footer className="mobile-menu-footer">
        <Link
          to="/"
          state={{ newConversation: true }}
          className="mobile-menu-compose"
          onClick={guardLink}
        >
          <SquarePen size={22} aria-hidden />
          {interfaceCopy('新会话')}
        </Link>
        {status === 'authenticated' ? (
          <Link to="/settings" onClick={guardLink} aria-label={interfaceCopy('设置')}>
            <Settings size={23} aria-hidden />
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => {
              history?.toggleHistory();
              requestLogin('manual');
            }}
          >
            {interfaceCopy('登录')}
          </button>
        )}
      </footer>
    </div>
  );
}
