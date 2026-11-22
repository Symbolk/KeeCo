import { lazy } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { useAuth } from '@keeco/shared/auth';
import { hasMobileNativeCarrier } from '../../shared/api/mobileNativeTransport';
import { nativeLinkSettings } from '../pages/ProfileDeviceConnections';
import { SettingsProfileLayout } from './SettingsCenter';

const ProfilePage = lazy(() => import('../pages/ProfilePage'));

function ModelAccessRedirect() {
  const location = useLocation();
  return <Navigate to={`/settings/models${location.search}`} state={location.state} replace />;
}

/** Client hosts manage device connections in the owning plugin; Web keeps the devices page. */
function DevicesPage() {
  const location = useLocation();
  const { user } = useAuth();
  if (user?.kind === 'local-owner' || hasMobileNativeCarrier())
    return <Navigate to={nativeLinkSettings('device-link')} state={location.state} replace />;
  return <ProfilePage />;
}

export const profileRoutes: RouteObject[] = [
  {
    path: '/profile',
    element: <SettingsProfileLayout />,
    children: [
      { index: true, element: <ProfilePage /> },
      { path: 'downloads', element: <ProfilePage /> },
      { path: 'token', element: <ProfilePage /> },
      { path: 'billing', element: <ProfilePage /> },
      { path: 'model-access', element: <ModelAccessRedirect /> },
      { path: 'memory', element: <Navigate to="/memory/personal" replace /> },
      { path: 'materials', element: <Navigate to="/memory/personal" replace /> },
      { path: 'experiences', element: <Navigate to="/memory/personal" replace /> },
      { path: 'api-keys', element: <ProfilePage /> },
      { path: 'card', element: <Navigate to="/profile" replace /> },
      { path: 'insights', element: <ProfilePage /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'connections', element: <Navigate to="/settings/capabilities/plugins" replace /> },
      { path: 'delegations', element: <Navigate to="/profile" replace /> },
      { path: 'exit', element: <Navigate to="/profile" replace /> }
    ]
  }
];
