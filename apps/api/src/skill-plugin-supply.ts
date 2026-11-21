import { parseStandaloneSkillPackage, toStandardPackageSupply } from '@keeco/imports';
import { StandardPluginError } from '@keeco/plugin-platform';

export function skillPluginSupply(files: { path: string; content: Uint8Array }[], source?: string) {
  try {
    return toStandardPackageSupply(parseStandaloneSkillPackage(files, source));
  } catch (cause) {
    throw new StandardPluginError(
      'invalid_package',
      cause instanceof Error ? cause.message : 'Invalid skill directory'
    );
  }
}
