import { lazy } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { SettingsProfileLayout } from './SettingsCenter';

const ProfilePage = lazy(() => import('../pages/ProfilePage'));

function ModelAccessRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('tab', 'connected');
  return <Navigate to={`/market/models?${params}`} state={location.state} replace />;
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
      { path: 'devices', element: <ProfilePage /> },
      { path: 'connections', element: <ProfilePage /> },
      { path: 'delegations', element: <Navigate to="/profile" replace /> },
      { path: 'exit', element: <Navigate to="/profile" replace /> }
    ]
  }
];
