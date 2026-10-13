import { Navigate } from 'react-router-dom';
import { hasPermission, useAuth } from '@keeco/shared/auth';
import { buildCenterNavigation } from '../../navigation';
import ManagementAccessEmptyPage from '../ManagementAccessEmptyPage';
import RestoredManagementCapabilityPage from '../RestoredManagementCapabilityPage';

/** Never send a catalog-only operator into the workspace-management guard. */
export default function CenterLandingPage() {
  const { user } = useAuth();
  if (hasPermission(user?.roles ?? [], 'tenant.manage')) {
    return <RestoredManagementCapabilityPage scope="platform" path="" />;
  }
  const entry = buildCenterNavigation().find(
    (item) =>
      item.to !== '/center' &&
      (!item.requiredAnyPermissions ||
        item.requiredAnyPermissions.some((permission) =>
          hasPermission(user?.roles ?? [], permission)
        ))
  );
  return entry ? <Navigate to={entry.to} replace /> : <ManagementAccessEmptyPage />;
}
