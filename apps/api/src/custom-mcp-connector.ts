import { createHash } from 'node:crypto';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { StandardPluginError, type StandardActor } from '@keeco/plugin-platform';
import { z } from 'zod';

export const customMcpSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  url: z.string().trim().url().max(2048),
  transport: z.literal('streamable-http'),
  idempotencyKey: z.string().min(1).max(160)
});

/** A content namespace, never an entity ID. All durable IDs remain service-assigned UUID v7. */
export function customMcpSupply(actor: StandardActor, input: z.infer<typeof customMcpSchema>) {
  const suffix = createHash('sha256')
    .update(
      JSON.stringify([actor.tenantId, actor.subjectKind, actor.subjectId, input.idempotencyKey])
    )
    .digest('hex')
    .slice(0, 40);
  const packageKey = `custom-mcp-${suffix}`;
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: [
      {
        path: 'plugin.json',
        content: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
            name: packageKey,
            version: '1.0.0',
            description: input.name
          })
        )
      },
      {
        path: 'mcp.json',
        content: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
            mcpServers: { service: { type: input.transport, url: input.url } }
          })
        )
      }
    ]
  });
  if (!parsed.ok) throw new StandardPluginError('invalid_package', 'Invalid MCP endpoint');
  const supply = toStandardPackageSupply(parsed.pkg);
  if (supply.components.length !== 1 || supply.components[0]?.kind !== 'mcp-server')
    throw new StandardPluginError('invalid_package', 'Invalid MCP endpoint');
  return { supply, packageKey };
}
