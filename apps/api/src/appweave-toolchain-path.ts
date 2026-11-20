import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

/** Toolchain discovery stays local to the trusted installer, not the backend PATH. */
export function appweaveToolchainPath(): string {
  const paths = [dirname(process.execPath), process.env.PATH ?? ''];
  if (process.platform === 'win32') {
    const drive = process.env.SystemDrive ?? 'C:';
    const git = join(process.env.ProgramFiles ?? `${drive}\\Program Files`, 'Git', 'cmd');
    if (existsSync(join(git, 'git.exe'))) paths.push(git);
  }
  return paths.filter(Boolean).join(delimiter);
}
