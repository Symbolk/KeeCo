import { apiGet } from '@keeco/shared/api/client';
import type { CapabilityConnections } from '@keeco/contracts';
import type { BuiltinOffer, PluginPackage } from './pluginLibraryPresentation';

export async function loadStandardPluginPackages(signal: AbortSignal) {
  const { packages, builtins, platformPlugins, connections } = await apiGet<{
    packages: PluginPackage[];
    builtins?: BuiltinOffer[];
    platformPlugins?: BuiltinOffer[];
    /** Which connection plugins run for this user. Absent on hosts that predate it. */
    connections?: CapabilityConnections;
  }>('/api/v1/standard-plugins/packages', { signal });
  return {
    packages,
    offers: [...(platformPlugins ?? []), ...(builtins ?? [])],
    connections: connections ?? { enterprise: false, community: false }
  };
}
