import { Suspense, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  DesktopWindowProvider,
  useDesktopWindow
} from '@keeco/components/advanced/DesktopWindowContext';
import { SettingsLayout } from '@keeco/components/advanced/SettingsLayout';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { LOGIN_CONTINUE_PATH, useAuth } from '@keeco/shared/auth';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { useAccountConnection } from '../../shared/hooks/useAccountConnection';
import {
  isSettingsManagedPath,
  settingsSectionFor,
  translatedSettingsGroups
} from './settingsNavigation';
import { isMarketAuthoringPath } from '../pages/marketRoutes';

export function SettingsCenter({ children }: { children: ReactNode }) {
  const location = useLocation();
  if (!isSettingsManagedPath(location.pathname)) return <>{children}</>;
  return <SettingsCenterContent>{children}</SettingsCenterContent>;
}

function SettingsCenterContent({ children }: { children: ReactNode }) {
  useInterfaceLanguage();
  const location = useLocation();
  const host = useDesktopWindow();
  const nativeMobile = hasMobileNativeCarrier();
  const { status } = useAuth();
  const connection = useAccountConnection({ enabled: status === 'authenticated' });
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const activeId = settingsSectionFor(location.pathname, location.search, location.hash);
  const groups = translatedSettingsGroups()
    .map((group) => ({
      label: group.label,
      items: group.items
        .filter((item) => {
          if (connection.data?.mode === 'local' && ['token', 'billing'].includes(item.id))
            return false;
          if (
            nativeMobile &&
            !['general', 'appearance', 'preferences', 'account', 'devices', 'about'].includes(
              item.id
            )
          )
            return false;
          return true;
        })
        .map(({ Icon, ...item }) => ({ ...item, icon: <Icon size={17} /> }))
    }))
    .filter((group) => group.items.length > 0);
  return (
    <SettingsLayout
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
        <Suspense fallback={<p role="status">{interfaceCopy('正在打开…')}</p>}>{children}</Suspense>
      </DesktopWindowProvider>
    </SettingsLayout>
  );
}

export function SettingsProfileLayout() {
  const { user } = useAuth();
  if (user?.passwordChangeRequired) return <Navigate to={LOGIN_CONTINUE_PATH} replace />;
  return <Outlet />;
}
