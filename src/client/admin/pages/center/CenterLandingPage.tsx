import { ChevronRight } from 'lucide-react';
import { ProPageContainer } from '@keeco/components/advanced/ProPageContainer';
import { Link, Navigate } from 'react-router-dom';
import { hasPermission, useAuth } from '@keeco/shared/auth';
import { adminNavigationGroups, buildCenterNavigation } from '../../navigation';
import ManagementAccessEmptyPage from '../ManagementAccessEmptyPage';
import { restoredManagementCapabilities } from '../../../shared/menu/restoredCapabilities';
import './CenterLandingPage.css';

/** Never send a catalog-only operator into the workspace-management guard. */
export default function CenterLandingPage() {
  const { user } = useAuth();
  const accessible = buildCenterNavigation().filter(
    (item) =>
      !item.requiredAnyPermissions ||
      item.requiredAnyPermissions.some((perm) => hasPermission(user?.roles ?? [], perm))
  );
  if (hasPermission(user?.roles ?? [], 'tenant.manage')) {
    const pending = restoredManagementCapabilities.filter((item) => item.scope === 'platform');
    return (
      <ProPageContainer surface="admin">
        <div className="platform-workbench">
          {adminNavigationGroups.map((group) => {
            const pages = accessible.filter(
              (item) =>
                item.group === group.key &&
                item.key !== 'audit' &&
                !pending.some((entry) => entry.key === item.key)
            );
            return pages.length ? (
              <section key={group.key}>
                <h2>{group.label}</h2>
                {pages.map(({ key, to, fallbackLabel, icon: Icon }) => (
                  <Link key={key} to={to}>
                    <Icon aria-hidden size={18} />
                    <span>{fallbackLabel}</span>
                    <ChevronRight aria-hidden size={16} />
                  </Link>
                ))}
              </section>
            ) : null;
          })}
        </div>
        <p className="platform-workbench-status">
          {pending.find((item) => item.key === 'overview')?.status}
        </p>
      </ProPageContainer>
    );
  }
  const entry = accessible.find((item) => item.to !== '/center');
  return entry ? <Navigate to={entry.to} replace /> : <ManagementAccessEmptyPage />;
}
