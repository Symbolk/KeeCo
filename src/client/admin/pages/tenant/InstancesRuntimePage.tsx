import { ServicesRuntimePage as TenantServicesRuntime } from '../ops/services/ServicesRuntimePage';

export default function TenantInstancesRuntimePage() {
  return <TenantServicesRuntime scope="tenant" />;
}
