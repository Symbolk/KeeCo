import { lstat, readdir, readFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { parseAppPackage } from '../packages/app-store/dist/app-package.js';

/** Local authoring only. Runtime uploads use the authorized artifact reader. */
export async function readApplicationPackage(directory) {
  const root = resolve(directory);
  if (!(await lstat(root)).isDirectory())
    throw new Error('Expected an application package directory');
  const files = [];
  let total = 0;
  let entries = 0;
  async function visit(path, depth) {
    if (depth > 64) throw new Error('Application package directory nesting exceeds 64 levels');
    for (const child of (await readdir(path, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      if (++entries > 8192) throw new Error('Application package has too many directory entries');
      const location = resolve(path, child.name);
      if (child.isSymbolicLink()) throw new Error('Application package symlinks are not supported');
      if (child.isDirectory()) await visit(location, depth + 1);
      else if (child.isFile()) {
        total += (await lstat(location)).size;
        if (total > 64 * 1024 * 1024 || files.length >= 4096)
          throw new Error('Application package exceeds intake limits');
        files.push({
          path: relative(root, location).split(sep).join('/'),
          bytes: await readFile(location)
        });
      } else throw new Error('Application package must contain regular files');
    }
  }
  await visit(root, 0);
  return { files, parsed: parseAppPackage(files) };
}
