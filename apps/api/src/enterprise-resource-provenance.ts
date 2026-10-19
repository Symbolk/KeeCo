import type { Pool } from 'pg';
import type { BoundTool } from '@keeco/agent-runtime';

/** The catalog has already filtered instances to the authenticated account. */
export function enterpriseCapabilityProvided(
  definition: {
    domain: string;
    tenantId?: string | undefined;
    instances?: readonly { scope: { tenantId: string } }[] | undefined;
  },
  contexts: readonly { tenantId: string; kind: string }[]
): boolean {
  const enterpriseTenants = new Set(
    contexts.filter((context) => context.kind === 'organization').map((context) => context.tenantId)
  );
  if (definition.instances)
    return definition.instances.some((instance) => enterpriseTenants.has(instance.scope.tenantId));
  if (definition.tenantId) return enterpriseTenants.has(definition.tenantId);
  // Directory operations exclusively use organization contexts in the permission owner.
  return definition.domain === '通讯录' && enterpriseTenants.size > 0;
}

/** Presentation from the actual resource owner, never the current page or conversation. */
export async function enterpriseToolCapabilities(
  pool: Pick<Pool, 'query'>,
  tools: readonly BoundTool[]
): Promise<string[]> {
  const installationOf = (tool: BoundTool) =>
    tool.plugin?.installationId ??
    (tool.sessionPlugin && 'installationId' in tool.sessionPlugin
      ? tool.sessionPlugin.installationId
      : undefined);
  const ids = [...new Set(tools.map(installationOf).filter((id): id is string => Boolean(id)))];
  const installations = ids.length
    ? new Set(
        (
          await pool.query<{ id: string }>(
            "SELECT p.id FROM plugin_installations p JOIN identity_tenants t ON t.id=p.tenant_id WHERE p.id=ANY($1::text[]) AND t.kind='organization'",
            [ids]
          )
        ).rows.map((row) => row.id)
      )
    : new Set<string>();
  return tools
    .filter(
      (tool) =>
        tool.connector?.visibility === 'organization' ||
        installations.has(installationOf(tool) ?? '')
    )
    .map((tool) => tool.capability);
}
