import { SettingsProfileLayout } from '../settings/SettingsCenter';
import { ManagementCredentialBoundary } from '../../shared/auth/ManagementCredentialBoundary';
import { lazy } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { RequireAnyPermission, RequirePermission } from '@keeco/shared/auth/core';
import { BrandingProvider } from '@keeco/shared/branding/provider';
import { centerPageRoutes, copyAdminRoutes, tenantPageRoutes } from '../../admin/routes';
import ManagementAppShell from './ManagementAppShell';
import { ManagementSurfaceBoundary } from '../../shared/auth/productSurface';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import type { ManagementScope } from '../../shared/menu/types';

function ManagementWindowGate({ scope }: { scope: ManagementScope }) {
  return scope === 'personal' ? (
    <SettingsProfileLayout />
  ) : (
    <ManagementSurfaceBoundary>
      <ManagementCredentialBoundary scope={scope}>
        <ManagementWindowContent scope={scope} />
      </ManagementCredentialBoundary>
    </ManagementSurfaceBoundary>
  );
}

function ManagementWindowContent({ scope }: { scope: ManagementScope }) {
  const preview = useDesktopWindow()?.catalogPreview === true;
  // In UX only the menu shell is public. The shell checks the real page permission
  // before mounting Outlet, so unauthorized business components never run.
  if (preview) return <ManagementAppShell scope={scope} catalogPreview />;
  if (scope === 'platform')
    return (
      <RequireAnyPermission
        perms={['tenant.manage', 'platform.catalog.manage', 'platform.audit.view']}
      >
        <ManagementAppShell scope={scope} />
      </RequireAnyPermission>
    );
  if (scope === 'tenant')
    return (
      <RequirePermission perm="workspace.access">
        <ManagementAppShell scope={scope} />
      </RequirePermission>
    );
  return <ManagementAppShell scope={scope} />;
}

const ForbiddenPage = lazy(() => import('../../admin/pages/forbidden/ForbiddenPage'));
const ProfilePage = lazy(() => import('../pages/ProfilePage'));

function ModelAccessRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('tab', 'connected');
  return <Navigate to={`/market/models?${params}`} state={location.state} replace />;
}

/**
 * 桌面宿主窗口内的管理端路由：平台管理 /platform（兼容 /center）、
 * 控制台 /console（兼容 /tenant）与个人中心 /profile 作为桌面窗口打开，页面表与
 * Web 管理站共用，外壳换成 ManagementAppShell、守卫保持一致；/forbidden 在窗口内渲染。
 */
export const managementWindowRoutes: RouteObject[] = [
  { path: '/forbidden', element: <ForbiddenPage /> },
  {
    path: '/platform',
    element: (
      <BrandingProvider app="admin">
        <ManagementWindowGate scope="platform" />
      </BrandingProvider>
    ),
    children: copyAdminRoutes(centerPageRoutes)
  },
  {
    path: '/center',
    element: (
      <BrandingProvider app="admin">
        <ManagementWindowGate scope="platform" />
      </BrandingProvider>
    ),
    children: copyAdminRoutes(centerPageRoutes)
  },
  {
    path: '/console',
    element: (
      <BrandingProvider app="admin">
        <ManagementWindowGate scope="tenant" />
      </BrandingProvider>
    ),
    children: copyAdminRoutes(tenantPageRoutes)
  },
  {
    path: '/tenant',
    element: (
      <BrandingProvider app="admin">
        <ManagementWindowGate scope="tenant" />
      </BrandingProvider>
    ),
    children: copyAdminRoutes(tenantPageRoutes)
  },
  {
    path: '/profile',
    element: <ManagementWindowGate scope="personal" />,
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
