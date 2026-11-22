import type { McpRegistryEntry, DiscoveredMcpService } from '@keeco/contracts';
import type { StandardActor, StandardPluginService } from '@keeco/plugin-platform';

/** A shipped plugin can project its connections after the host resolves current installation facts. */
export type McpRegistryProjection = (context: {
  actor: StandardActor;
  installations: Awaited<ReturnType<StandardPluginService['listInstallations']>>;
  listeners: readonly DiscoveredMcpService[];
  installedUrls: ReadonlySet<string>;
  entries: McpRegistryEntry[];
}) => Promise<McpRegistryEntry[]>;
