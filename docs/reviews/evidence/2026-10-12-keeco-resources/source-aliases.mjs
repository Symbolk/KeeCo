// Resolve workspace package exports to CURRENT TypeScript source for this audit.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
export function sourceAliases() {
  const aliases = {};
  function scan(base) {
    for (const row of readdirSync(base, { withFileTypes: true })) {
      if (!row.isDirectory()) continue;
      const directory = resolve(base, row.name);
      if (!existsSync(`${directory}/package.json`)) {
        if (row.name === 'development-runtime') scan(directory);
        continue;
      }
      const manifest = JSON.parse(readFileSync(`${directory}/package.json`, 'utf8'));
      for (const [key, entry] of Object.entries(manifest.exports ?? {})) {
        let target = typeof entry === 'string' ? entry : (entry.import ?? entry.default);
        if (typeof target !== 'string' || !key.startsWith('.')) continue;
        if (key === './*' && target === './dist/*.js') {
          for (const file of readdirSync(`${directory}/src`, { recursive: true })) {
            if (file.endsWith('.ts') && !file.endsWith('.d.ts'))
              aliases[`${manifest.name}/${file.slice(0, -3)}`] = resolve(directory, 'src', file);
          }
          continue;
        }
        target = resolve(directory, target.replace('/dist/', '/src/').replace(/\.js$/, '.ts'));
        if (existsSync(target)) aliases[manifest.name + (key === '.' ? '' : key.slice(1))] = target;
      }
    }
  }
  scan(resolve('packages'));
  return Object.fromEntries(Object.entries(aliases).sort(([a], [b]) => b.length - a.length));
}
