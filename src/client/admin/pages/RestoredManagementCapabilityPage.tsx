import { RequireAnyPermission } from '@keeco/components/advanced/auth/RequireAnyPermission';
import { restoredManagementCapabilities } from '../../shared/menu/restoredCapabilities';
import { SandboxGovernancePage } from './tenant/SandboxGovernancePage';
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
    scope === 'tenant' && path === 'sandboxes' ? (
      <SandboxGovernancePage name={capability.name} unavailableDetail={capability.status} />
    ) : (
      <PendingCapabilityContent name={capability.name} status={capability.status} />
    );
  return capability.permissions?.length ? (
    <RequireAnyPermission perms={capability.permissions}>{content}</RequireAnyPermission>
  ) : (
    content
  );
}
