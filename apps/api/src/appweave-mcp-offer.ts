import { readFileSync } from 'node:fs';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { StandardPluginError } from '@keeco/plugin-platform';

const root = new URL(
  '../../../packages/plugins/src/modules/appweave-mcp/agent-plugin/',
  import.meta.url
);
const files = ['plugin.json', 'mcp.json', 'skills/appweave-mcp/SKILL.md'].map((path) => ({
  path,
  content: readFileSync(new URL(path, root))
}));

function readPlugin() {
  const parsed = parseAgentPluginPackage({ market: 'agent-plugins', files });
  if (
    !parsed.ok ||
    !parsed.pkg.skills.some((skill) => skill.name === 'appweave-mcp') ||
    !parsed.pkg.servers.some((server) => server.name === 'service')
  )
    throw new StandardPluginError('invalid_package', 'Invalid AppWeave MCP plugin package');
  return toStandardPackageSupply(parsed.pkg);
}

/** Embedded offer (LinKeeMem posture): a shipped agent-plugin whose stdio MCP
 *  facade is spawned and supervised by the host — no operator configuration. */
export const appweaveMcpOffer = {
  key: 'appweave-mcp',
  agentPlugin: readPlugin(),
  scope: async () => 'user' as const
};
