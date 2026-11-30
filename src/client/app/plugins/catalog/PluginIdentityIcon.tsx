import type { SessionPluginProduct } from '@keeco/contracts';
import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import './PluginIdentityIcon.css';

export function PluginIdentityIcon({
  product,
  category = 'plugins'
}: {
  product: Pick<SessionPluginProduct, 'sourceNamespace' | 'packageKey' | 'icon'>;
  category?: 'plugins' | 'mcp';
}) {
  return (
    <span className="plugin-identity-icon" aria-hidden="true">
      <CapabilityCatalogMark category={category} src={product.icon} size={24} />
    </span>
  );
}
