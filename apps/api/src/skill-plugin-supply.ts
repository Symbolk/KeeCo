import { createHash } from 'node:crypto';
import { ASSET_I18N_NAMESPACE } from '@keeco/contracts';
import {
  PLUGIN_SCHEMA,
  parseAgentPluginPackage,
  parseAgentSkill,
  toStandardPackageSupply
} from '@keeco/imports';
import { StandardPluginError } from '@keeco/plugin-platform';

/** Wrap only the supplied skill directory. Root scripts and plugin manifests inside it are skill assets. */
export function skillPluginSupply(files: { path: string; content: Uint8Array }[], source?: string) {
  const entry = files.find((file) => file.path === 'SKILL.md');
  if (!entry) throw new StandardPluginError('invalid_package', 'Missing SKILL.md');
  let skill;
  try {
    skill = parseAgentSkill(entry.content);
  } catch {
    throw new StandardPluginError('invalid_package', 'Invalid SKILL.md');
  }
  const key = createHash('sha256')
    .update(source ?? skill.name)
    .digest('hex')
    .slice(0, 32);
  const plugin = {
    $schema: PLUGIN_SCHEMA,
    name: 'local-skill-' + key,
    description: skill.metadata['description'],
    extensions: {
      [ASSET_I18N_NAMESPACE]: {
        i18n: { defaultLocale: 'en', translations: { en: { name: skill.name } } }
      }
    }
  };
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: [
      { path: 'plugin.json', content: Buffer.from(JSON.stringify(plugin)) },
      ...files.map((file) => ({ ...file, path: 'skills/' + skill.name + '/' + file.path }))
    ]
  });
  if (!parsed.ok || parsed.pkg.skills.length !== 1)
    throw new StandardPluginError('invalid_package', 'Invalid skill directory');
  return toStandardPackageSupply(parsed.pkg);
}
