import { createRequire } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

// Test runners locate the installed host binary without loading its runtime.
export function electronBinary() {
  const root = dirname(createRequire(import.meta.url).resolve('electron'));
  const name = readFileSync(join(root, 'path.txt'), 'utf8').trim();
  const dist = join(root, 'dist');
  const binary = join(dist, name);
  if (
    !name ||
    isAbsolute(name) ||
    relative(dist, binary).startsWith('..') ||
    !statSync(binary).isFile()
  )
    throw new Error('Installed Electron binary is missing or invalid');
  return binary;
}
