import { readFileSync } from 'node:fs';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import { StandardPluginError } from '@keeco/plugin-platform';

const root = new URL('../../../packages/plugins/src/builtin/memory/agent-plugin/', import.meta.url);
const files = ['plugin.json', 'mcp.json', 'skills/linkeemem/SKILL.md'].map((path) => ({
  path,
  content: readFileSync(new URL(path, root))
}));
function readPlugin(assets: typeof files) {
  const parsed = parseAgentPluginPackage({ market: 'agent-plugins', files: assets });
  if (
    !parsed.ok ||
    !parsed.pkg.skills.some((skill) => skill.name === 'linkeemem') ||
    !parsed.pkg.servers.some((server) => server.name === 'linkeemem')
  )
    throw new StandardPluginError('invalid_package', 'Invalid LinKeeMem plugin or endpoint');
  return toStandardPackageSupply(parsed.pkg);
}

export const linKeeMemOffer = {
  key: 'memory',
  agentPlugin: readPlugin(files),
  scope: async () => 'user' as const
};

/** A separately named personal installation keeps the shipped Skill and changes the connection target. */
export function configureLinKeeMemPlugin(packageKey: string, name: string, url: string) {
  return readPlugin(
    files.map((file) => {
      if (file.path !== 'plugin.json' && file.path !== 'mcp.json') return file;
      const document = JSON.parse(file.content.toString('utf8'));
      if (file.path === 'mcp.json') {
        document.mcpServers.linkeemem.url = url;
      } else {
        document.name = packageKey;
        document.description = name;
        const { translations } = document.extensions['cn.ac.tlaic.keeco'].i18n;
        translations['zh-CN'].name = name;
        translations.en.name = name;
      }
      return { path: file.path, content: Buffer.from(JSON.stringify(document)) };
    })
  );
}
