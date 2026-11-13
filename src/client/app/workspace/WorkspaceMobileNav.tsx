import { spectrumIcons } from '@keeco/shared/icons/SpectrumIcon';
import { Button } from '@keeco/components/basic';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { MouseEvent } from 'react';
import { Link, useLocation, useNavigate, type Location } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { NavigationMenuIcon } from '@keeco/components/basic/NavigationMenuIcon';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { useAuth } from '@keeco/shared/auth';
import { useAuthChallenge } from '@keeco/shared/auth/authChallengeContext';
import { useSharedSessionLayout } from '../session/SessionLayout';
import { hasManagementSurface } from '@keeco/shared/auth/managementSurface';
import { WorkspaceAccountMenu } from './WorkspaceAccountMenu';
import { workspaceEntriesForHost } from './workspaceNavEntries';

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
  const navigate = useNavigate();
  const { user, status } = useAuth();
  const { requestLogin } = useAuthChallenge();
  const native = hasMobileNativeCarrier();
  const guardLink = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!(history?.beforeNavigate?.() ?? true)) event.preventDefault();
  };
  const entries = workspaceEntriesForHost(native);
  return (
    <div className="mobile-menu-content">
      <header className="mobile-menu-heading">
        <strong>KeeCo</strong>
        <Button
          htmlType="button"
          aria-label={interfaceCopy('收起导航')}
          aria-expanded={history?.historyOpen}
          onClick={history?.toggleHistory}
        >
          <NavigationMenuIcon mirrored />
        </Button>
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
                if (retained) activateApplication(retained.id, href);
                else navigate(href);
              }}
            >
              <Icon size={24} aria-hidden />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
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
          <Plus size={22} aria-hidden />
          {interfaceCopy('新会话')}
        </Link>
        {hasManagementSurface(user) ? (
          <WorkspaceAccountMenu beforeNavigate={history?.beforeNavigate} />
        ) : status === 'authenticated' ? (
          <Link
            to="/settings"
            state={{ settingsReturnTo: location.pathname + location.search }}
            onClick={guardLink}
            aria-label={interfaceCopy('设置')}
          >
            <spectrumIcons.settings size={24} aria-hidden />
          </Link>
        ) : (
          <Button
            htmlType="button"
            onClick={() => {
              history?.toggleHistory();
              requestLogin('manual');
            }}
          >
            {interfaceCopy('登录')}
          </Button>
        )}
      </footer>
    </div>
  );
}
