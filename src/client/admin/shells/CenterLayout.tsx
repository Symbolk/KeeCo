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

  return (
    <AdminConsoleLayout
      surface="platform"
      activeKey={activeKey}
      items={navItems}
      rootLabel="平台控制台"
      ariaLabel="平台控制台导航"
      pageLabel="平台控制台"
      account={{
        user,
        onLogout: logout
      }}
    >
      <Outlet />
    </AdminConsoleLayout>
  );
}
