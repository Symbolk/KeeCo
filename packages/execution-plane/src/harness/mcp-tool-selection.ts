import type { ExecutionBinding } from '@keeco/agent-runtime';
import type { ToolDefinition, ToolRuntime } from '@keeco/harness/runtime/tools';
import type { InstalledMcpReadyComponent } from '@keeco/protocol-mcp';

/** Host metadata survives registration wrappers, but is never model input. */
export const mcpInstallationVariants = Symbol('mcp-installation-variants');
export type McpInstallationScope = Omit<InstalledMcpReadyComponent, 'tools' | 'componentName'>;
export interface McpToolVariant {
  identity: string;
  scope: McpInstallationScope;
  definition: ToolDefinition;
}
export type McpRoutedTool = ToolDefinition & {
  [mcpInstallationVariants]?: readonly McpToolVariant[];
};
export function mcpVariants(tool: object): readonly McpToolVariant[] | undefined {
  return (tool as McpRoutedTool)[mcpInstallationVariants];
}

/** Selection uses only sealed host facts. Never enumeration order or model args. */
export function matchesMcpBinding(
  scope: McpInstallationScope,
  capability: string,
  operation: string | undefined,
  binding: ExecutionBinding | null | undefined
): boolean {
  if (!binding || !scope.principal) return false;
  const principal = binding.principal;
  const owner = scope.principal;
  if (
    principal.tenantId !== scope.tenantId ||
    principal.tenantId !== owner.tenantId ||
    principal.workspaceId !== owner.workspaceId ||
    principal.subject.id !== owner.subjectId ||
    principal.subject.kind !== owner.subjectKind
  )
    return false;
  return binding.tools.some((tool) => {
    const installation = tool.plugin;
    const provider = installation?.provider;
    return (
      tool.capability === capability &&
      operation !== undefined &&
      tool.operations.includes(operation) &&
      installation?.installationId === scope.installationId &&
      installation.packageKey === scope.packageKey &&
      installation.packageDigest === scope.packageDigest &&
      installation.installationControlVersion === scope.controlVersion &&
      provider?.kind === 'package' &&
      provider.protocol === 'mcp' &&
      provider.sourceId === scope.installationId &&
      provider.sourceRevisionId === scope.componentId
    );
  });
}
function selectVariant(tool: ToolDefinition, binding: ExecutionBinding | null | undefined) {
  const matches = mcpVariants(tool)?.filter((variant) =>
    matchesMcpBinding(
      variant.scope,
      variant.definition.executionPin!.capability,
      variant.definition.executionPin!.operation,
      binding
    )
  );
  // Multiple live acquisitions of the exact same installation are equivalent;
  // contradictory contracts for that exact pin must still be refused.
  if (!matches?.length) return undefined;
  const first = matches[0]!;
  return matches.every((v) => v.identity === first.identity) ? first : undefined;
}

export function selectMcpTool(tool: ToolDefinition, binding: ExecutionBinding | null | undefined) {
  return selectVariant(tool, binding)?.definition;
}

/** Mirror only the installation and operations sealed for this agent. A withdrawn
 * local definition must never fall through to another installation's global route. */
export function bindMcpTools(
  tools: ToolRuntime,
  binding: ExecutionBinding | undefined,
  installed: () => readonly ToolDefinition[]
): () => void {
  const masked = new Set<string>();
  const registrations = new Map<string, { identity: string; release: () => void }>();
  const refresh = () => {
    const routed = installed().filter((tool) => mcpVariants(tool));
    const newNames = routed.map((tool) => tool.name).filter((name) => !masked.has(name));
    if (newNames.length) {
      tools.restrict({ deny: newNames });
      for (const name of newNames) masked.add(name);
    }
    const selected = new Map(routed.map((tool) => [tool.name, selectVariant(tool, binding)]));
    for (const [name, current] of registrations) {
      if (selected.get(name)?.identity === current.identity) continue;
      current.release();
      registrations.delete(name);
    }
    for (const [name, variant] of selected) {
      if (!variant || registrations.has(name)) continue;
      const { definition } = variant;
      const product = binding?.tools.find(
        (tool) => tool.capability === definition.executionPin?.capability
      )?.sessionPluginProduct;
      registrations.set(name, {
        identity: variant.identity,
        release: tools.register(
          product?.name && product.name !== product.packageKey
            ? {
                ...definition,
                description: [
                  definition.description,
                  `MCP service: ${JSON.stringify(product.name)}`
                ]
                  .filter(Boolean)
                  .join('\n')
              }
            : definition
        )
      });
    }
  };
  refresh();
  return refresh;
}
