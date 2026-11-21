import { CapabilityCatalogMark } from '@keeco/shared/icons/CapabilityCatalogMark';
import type { PluginPackage } from './pluginLibraryPresentation';

export function PluginMark({ pkg }: { pkg: PluginPackage }) {
  return <CapabilityCatalogMark category="plugins" src={pkg.icon} />;
}
