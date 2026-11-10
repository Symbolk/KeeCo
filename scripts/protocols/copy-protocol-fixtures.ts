import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Materialize the containment fixture in a disposable tree, including its directory symlink. */
export function copyProtocolFixtures(source: string): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'keeco-protocol-fixtures-')));
  try {
    const relativeSkills = 'samples/agent-plugins/packages/escape-plugin/skills';
    const generatedLink = join(source, relativeSkills, 'linked-outside');
    cpSync(source, directory, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (path) => path !== generatedLink
    });
    const skills = join(directory, relativeSkills);
    if (realpathSync(skills) !== skills) throw new Error('Unexpected symlink in fixture parent');
    symlinkSync('../../_outside-root/rogue', join(skills, 'linked-outside'), 'dir');
    return directory;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
