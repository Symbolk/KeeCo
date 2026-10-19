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
export function mcpVariants(tool: ToolDefinition): readonly McpToolVariant[] | undefined {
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
export function selectMcpTool(tool: ToolDefinition, binding: ExecutionBinding | null | undefined) {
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
  return matches.every((v) => v.identity === first.identity) ? first.definition : undefined;
}

/** Install the selected contract before prompt assembly and agent.capabilities.
 * ToolRuntime still owns dispatch and ctx.approval; the MCP owner validates inputs. */
export function bindMcpTools(
  tools: ToolRuntime,
  binding: ExecutionBinding | undefined,
  installedDefinitions: readonly ToolDefinition[]
): void {
  // A child inherits its parent's masks, but has its own sealed installation.
  // Resolve against the live host registry, not the parent's selected contract.
  const routed = installedDefinitions.filter((tool) => mcpVariants(tool));
  if (!routed.length) return;
  tools.restrict({ deny: routed.map((tool) => tool.name) });
  for (const tool of routed) {
    const selected = selectMcpTool(tool, binding);
    if (selected) tools.register(selected);
  }
}
