import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { StandardPluginError, type StandardActor } from '@keeco/plugin-platform';
import { configureLinkeeMemPlugin } from '@keeco/plugins/memory/host/offer';
import { linkeeMemConnection } from '@keeco/plugins/memory/public';
import { createHash } from 'node:crypto';
import { z } from 'zod';

const common = {
  name: z.string().trim().min(1).max(100),
  idempotencyKey: z.string().min(1).max(160)
};
export const customMcpSchema = z.discriminatedUnion('transport', [
  z.strictObject({
    ...common,
    url: z.string().trim().url().max(2048),
    transport: z.literal('streamable-http'),
    integration: z.literal(linkeeMemConnection.serverName).optional(),
    includeSkill: z.literal(true).optional()
  }),
  z.strictObject({
    ...common,
    command: z.string().min(1).max(200),
    args: z
      .array(
        z
          .string()
          .max(1024)
          .refine((value) => !value.includes('\0'))
      )
      .max(64),
    transport: z.literal('stdio')
  })
]);

export type CustomMcpRegistration = z.infer<typeof customMcpSchema>;

export function isStandaloneMcpInstallation(packageKey: string, installationKey: string) {
  return (
    /^custom-mcp-[a-f0-9]{40}$/.test(packageKey) && installationKey === packageKey + ':install'
  );
}

/** A content namespace, never an entity ID. All durable IDs remain service-assigned UUID v7. */
export function customMcpSupply(actor: StandardActor, input: CustomMcpRegistration) {
  const suffix = createHash('sha256')
    .update(
      JSON.stringify([actor.tenantId, actor.subjectKind, actor.subjectId, input.idempotencyKey])
    )
    .digest('hex')
    .slice(0, 40);
  const packageKey = `custom-mcp-${suffix}`;
  const library =
    input.transport === 'streamable-http' && input.integration === linkeeMemConnection.serverName;
  if (library && new URL(input.url).search)
    throw new StandardPluginError(
      'invalid_package',
      'Supply LinkeeMem credentials only through connection approval'
    );
  if (input.transport === 'streamable-http' && input.includeSkill) {
    if (!library)
      throw new StandardPluginError('invalid_package', 'A Skill requires a plugin preset');
    return { supply: configureLinkeeMemPlugin(packageKey, input.name, input.url), packageKey };
  }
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
            description: input.name,
            ...(library
              ? {
                  keywords: ['LinkeeMem'],
                  extensions: {
                    'cn.ac.tlaic.keeco': {
                      i18n: {
                        defaultLocale: 'zh-CN',
                        translations: { 'zh-CN': { name: input.name } }
                      }
                    }
                  }
                }
              : {})
          })
        )
      },
      {
        path: 'mcp.json',
        content: Buffer.from(
          JSON.stringify({
            $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
            mcpServers: {
              [library ? linkeeMemConnection.serverName : 'service']:
                input.transport === 'stdio'
                  ? { type: 'stdio', command: input.command, args: input.args }
                  : { type: input.transport, url: input.url }
            }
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
