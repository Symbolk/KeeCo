import type { BoundSessionPlugin } from '@keeco/agent-runtime';
import { sessionPluginSelectionKey, type SessionPluginProduct } from '@keeco/contracts';
import type { BoundTool } from '@keeco/agent-runtime';

/** What the session records about one plugin installation a run's tool is bound to.
 * The adoption fact and the lifecycle checkpoints derive the same identity from here. */
export interface BoundPluginAdoption {
  name: string;
  packageKey: string;
  installationId: string;
  installationControlVersion: number;
  packageVersion: string;
  operations: readonly string[];
  catalogKind?: 'mcp';
  /** The plugin's public identity when the binding carried one. */
  product?: SessionPluginProduct;
}

export function boundPluginAdoption(
  tool: BoundTool,
  composition: readonly BoundSessionPlugin[]
): BoundPluginAdoption | undefined {
  const key = tool.sessionPlugin && sessionPluginSelectionKey(tool.sessionPlugin);
  const entry = key
    ? composition.find((row) => sessionPluginSelectionKey(row.selection) === key)
    : undefined;
  const product = entry?.sessionPluginProduct ?? tool.sessionPluginProduct;
  const name = entry?.sessionPluginProduct?.name || tool.sessionPluginProduct?.name;
  if (tool.plugin) {
    return {
      ...tool.plugin,
      name: name || tool.plugin.packageKey,
      operations: tool.operations,
      ...(tool.plugin.provider?.protocol === 'mcp' ? { catalogKind: 'mcp' as const } : {}),
      ...(product ? { product } : {})
    };
  }
  if (!tool.component || !tool.cordis || !tool.sessionPlugin) return;
  return {
    name: name || tool.cordis.packageKey,
    packageKey: tool.component.packageKey,
    installationId: tool.component.installationId,
    installationControlVersion: tool.component.controlVersion,
    packageVersion: tool.cordis.version,
    operations: tool.cordis.selectionOperations,
    ...(product ? { product } : {})
  };
}

/** Every plugin installation the tools of a run are bound to, named as its adoption fact is.
 * The first tool of an installation names it, as the adoption recorder keeps the earliest. */
export function boundPluginInstallations(
  tools: readonly BoundTool[],
  composition: readonly BoundSessionPlugin[]
): BoundPluginAdoption[] {
  const installations = new Map<string, BoundPluginAdoption>();
  for (const tool of tools) {
    const adoption = boundPluginAdoption(tool, composition);
    if (adoption && !installations.has(adoption.installationId))
      installations.set(adoption.installationId, adoption);
  }
  return [...installations.values()];
}
