import { RequireAnyPermission } from '@keeco/shared/auth/core';
import { restoredManagementCapabilities } from '../../shared/menu/restoredCapabilities';
import { UnavailableGovernancePage } from './tenant/UnavailableGovernancePage';
import { PendingCapabilityContent } from './EnterpriseCapabilityPendingPage';

export default function RestoredManagementCapabilityPage({
  scope,
  path
}: {
  scope: 'platform' | 'tenant';
  path: string;
}) {
  const capability = restoredManagementCapabilities.find(
    (item) => item.scope === scope && item.path === path
  );
  if (!capability) throw new Error(`Unknown management capability: ${scope}/${path}`);
  const content =
    scope === 'tenant' && (path === 'sandboxes' || path === 'risks') ? (
      <UnavailableGovernancePage
        name={capability.name}
        status={capability.status}
        sandbox={path === 'sandboxes'}
      />
    ) : (
      <PendingCapabilityContent name={capability.name} status={capability.status} />
    );
  return capability.permissions?.length ? (
    <RequireAnyPermission perms={capability.permissions}>{content}</RequireAnyPermission>
  ) : (
    content
  );
}
