import { Outlet, useLocation } from 'react-router-dom';
import { hasPermission, useAuth } from '@keeco/shared/auth';
import { buildCenterNavigation, resolveAdminActiveKey } from '../navigation';
import { AdminConsoleLayout } from './AdminConsoleLayout';

export default function CenterLayout() {
  const location = useLocation();
  const { logout, user } = useAuth();

  const roles = user?.roles ?? [];
  const navItems = buildCenterNavigation().filter(
    (item) =>
      !item.requiredAnyPermissions ||
      item.requiredAnyPermissions.some((permission) => hasPermission(roles, permission))
  );
  const activeKey = resolveAdminActiveKey(location.pathname, navItems, navItems[0]?.key ?? '');
  const query = new URLSearchParams(location.search);
  const inTenantAnalysis = activeKey === 'tenants' && query.get('view') === 'analysis';
  query.delete('view');

  return (
    <AdminConsoleLayout
      surface="platform"
      activeKey={activeKey}
      localView={
        inTenantAnalysis
          ? {
              label: '用量分析',
              parentHref: location.pathname + (query.size ? '?' + query.toString() : '')
            }
          : undefined
      }
      items={navItems}
      rootLabel="平台管理"
      ariaLabel="平台管理导航"
      pageLabel="平台管理"
      account={{
        user,
        onLogout: logout
      }}
    >
      <Outlet />
    </AdminConsoleLayout>
  );
}
