import type { SessionPluginProduct } from '@keeco/contracts';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import './PluginIdentityIcon.css';

export function PluginIdentityIcon({
  product
}: {
  product: Pick<SessionPluginProduct, 'sourceNamespace' | 'packageKey' | 'icon'>;
}) {
  return (
    <span className="plugin-identity-icon" aria-hidden="true">
      <CapabilityCatalogMark category="plugins" src={product.icon} size={24} />
    </span>
  );
}
