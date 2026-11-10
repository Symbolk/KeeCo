import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Inspect the stylesheet the browser receives, including component-owned CSS imports. */
export function readStyles(file: string | URL, seen = new Set<string>()): string {
  const filename = typeof file === 'string' ? file : fileURLToPath(file);
  if (seen.has(filename)) return '';
  seen.add(filename);
  return readFileSync(filename, 'utf8').replace(
    /@import\s+['"]([^'"]+)['"];?/g,
    (rule, spec: string) => {
      const target = spec.startsWith('@keeco/components/')
        ? resolve(__dirname, '../../components', spec.slice('@keeco/components/'.length))
        : spec.startsWith('.')
          ? resolve(dirname(filename), spec)
          : undefined;
      return target ? readStyles(target, seen) : rule;
    }
  );
}
