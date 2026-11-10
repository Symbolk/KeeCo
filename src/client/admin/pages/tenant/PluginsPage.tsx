import { ProPageContainer } from '@keeco/components/advanced';
import { useActiveTenantScope } from '@keeco/shared/api';
import { HarnessLifecyclePanel } from './HarnessLifecyclePanel';
export default function PluginsPage() {
  const tenantId = useActiveTenantScope() ?? '';
  return (
    <ProPageContainer surface="admin">
      <HarnessLifecyclePanel tenantId={tenantId} />
    </ProPageContainer>
  );
}
