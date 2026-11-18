import { i18n } from '@keeco/shared/i18n';
import { useManagementScopes } from '../../shared/auth/useManagementScopes';
import { Suspense, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  DesktopWindowProvider,
  useDesktopWindow
} from '@keeco/components/advanced/DesktopWindowContext';
import { SettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button } from '@keeco/components/basic';
import { X } from 'lucide-react';
import { useSharedSessionLayout } from '../session/SessionLayout';
import './SettingsCenter.css';
import { LOGIN_CONTINUE_PATH, useAuth } from '@keeco/shared/auth';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import {
  isSettingsManagedPath,
  settingsPageTitle,
  settingsSectionFor,
  translatedSettingsGroups
} from './settingsNavigation';
import { isMarketAuthoringPath } from '../../shared/menu/marketRoutes';
import { useCompactViewport } from '../../shared/hooks/useCompactViewport';
import { MobileSettingsIndex } from '../pages/MobileSettingsIndex';

export function SettingsCenter({ children }: { children: ReactNode }) {
  const location = useLocation();
  const compact = useCompactViewport();
  if (compact && location.pathname === '/settings' && !location.search && !location.hash)
    return <MobileSettingsIndex />;
  if (!isSettingsManagedPath(location.pathname)) return <>{children}</>;
  return <SettingsCenterContent>{children}</SettingsCenterContent>;
}

function SettingsCenterContent({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const host = useDesktopWindow();
  const sessionLayout = useSharedSessionLayout();
  const navigate = useNavigate();
  const nativeMobile = hasMobileNativeCarrier();
  const compact = useCompactViewport();
  const { user } = useAuth();
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const activeId = settingsSectionFor(location.pathname, location.search, location.hash);
  const { scopes } = useManagementScopes(user);
  const groups = translatedSettingsGroups({
    management: scopes.length > 0,
    native: nativeMobile,
    local: user?.kind === 'local-owner'
  })
    .map((group) => ({
      label: group.label,
      items: group.items.map(({ Icon, ...item }) => ({
        ...item,
        label:
          compact && item.id === activeId
            ? settingsPageTitle(location.pathname, location.search, location.hash)
            : item.label,
        icon: compact ? <Icon size={24} /> : null
      }))
    }))
    .filter((group) => group.items.length > 0);
  const detail = new URLSearchParams(location.search).get('section');
  const pageTitle =
    location.pathname === '/settings' && (!detail || detail === 'general')
      ? location.hash === '#settings-about'
        ? interfaceCopy('版本与帮助')
        : i18n.t('settings.common.general')
      : settingsPageTitle(location.pathname, location.search, location.hash);
  const close = () => {
    if (sessionLayout?.closeSettings) return sessionLayout.closeSettings();
    const returnTo = location.state?.settingsReturnTo;
    navigate(
      typeof returnTo === 'string' &&
        returnTo.startsWith('/') &&
        !returnTo.startsWith('//') &&
        !isSettingsManagedPath(returnTo.split('?')[0])
        ? returnTo
        : '/'
    );
  };
  return (
    <div className="settings-center">
      {!compact && (
        <header className="settings-center-header">
          <span>{interfaceCopy('设置')}</span>
          <Button aria-label={interfaceCopy('关闭设置')} onClick={close}>
            <X size={20} strokeWidth={1.75} />
            {interfaceCopy('关闭')}
          </Button>
        </header>
      )}
      <SettingsLayout
        pageTitle={pageTitle}
        mobileDirectory
        hideHeading={location.pathname.startsWith('/settings/capabilities/')}
        title={interfaceCopy('设置')}
        navigationLabel={interfaceCopy('设置分类')}
        searchLabel={interfaceCopy('搜索设置')}
        emptyLabel={interfaceCopy('没有匹配的设置项')}
        groups={groups}
        activeId={activeId}
        toolbarRef={setToolbar}
        workspace={isMarketAuthoringPath(location.pathname)}
      >
        <DesktopWindowProvider
          value={{
            setCloseWarning: () => {},
            preservesDestination: () => false,
            ...host,
            embedded: true,
            navigationProvided: true,
            titlebarElement: toolbar
          }}
        >
          <Suspense fallback={<p role="status">{interfaceCopy('正在打开…')}</p>}>
            {children}
          </Suspense>
        </DesktopWindowProvider>
      </SettingsLayout>
    </div>
  );
}

export function SettingsProfileLayout() {
  const { user } = useAuth();
  const location = useLocation();
  if (user?.kind === 'local-owner' || hasMobileNativeCarrier()) {
    const path = location.pathname.replace(/\/$/, '');
    if (['/profile', '/profile/card'].includes(path))
      return <Navigate to="/profile/devices" state={location.state} replace />;
    if (
      ['/profile/api-keys', '/profile/token', '/profile/billing', '/profile/insights'].includes(
        path
      )
    )
      return <Navigate to="/profile/devices" state={location.state} replace />;
  }
  if (user?.passwordChangeRequired) return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  return <Outlet />;
}
