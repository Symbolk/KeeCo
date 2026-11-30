import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export async function sourceProject(root, options) {
  let manifest = {};
  try {
    const path = join(root, 'package.json');
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > 2_000_000) throw Error('Invalid project package.json');
    manifest = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const sourceName = manifest.name ?? basename(root);
  const requested = options.packageKey ?? sourceName;
  const key = typeof requested === 'string' ? requested.toLowerCase() : requested;
  if (
    typeof key !== 'string' ||
    !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(key) ||
    key.length > 128 ||
    key.startsWith('@keeco/') ||
    key.startsWith('keeco-command-')
  ) {
    throw Error('Supply an unreserved npm-style packageKey for the generated plugin');
  }
  const displayName = requested.split('/').at(-1);
  return {
    key,
    name: displayName[0].toUpperCase() + displayName.slice(1),
    version: options.version ?? '0.1.0'
  };
}
