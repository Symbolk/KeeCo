import { readFile, readdir, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePluginPackageMetadata } from '@keeco/contracts';
import { compileNativeProfile, parsePatchDocument } from '@keeco/harness';
import { toBundlePackageSupply } from '@keeco/imports';
import { format, resolveConfig } from 'prettier';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = resolve(root, 'packages/plugins/bundles');
const records = {};
for (const name of (await readdir(directory)).sort()) {
  const manifestBytes = await readFile(resolve(directory, name, 'package.json'));
  const metadata = parsePluginPackageMetadata(JSON.parse(manifestBytes.toString('utf8')));
  const files = [{ path: 'package.json', content: manifestBytes }],
    layers = [];
  for (const path of metadata.runtime.bundle.patch) {
    if (
      path.split('/').some((part) => !part || part === '..' || part === '.') ||
      path.startsWith('/') ||
      path.includes('\\')
    )
      throw new Error(`Invalid Bundle patch path: ${name}`);
    const content = await readFile(resolve(directory, name, path));
    files.push({ path, content });
    layers.push({
      origin: { kind: 'bundle', packageName: metadata.name, patchPath: path },
      expressionsApproved: false,
      patches: parsePatchDocument(content.toString('utf8'), path, false)
    });
  }
  // Hash the entire inventory, including host adapters, instructions and pinned upstream patches.
  async function assets(prefix = '') {
    const entries = await readdir(resolve(directory, name, prefix), { withFileTypes: true });
    for (const item of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = prefix + item.name;
      if (item.isDirectory()) await assets(path + '/');
      else if (!item.isFile()) throw new Error('Bundle assets must be regular files: ' + path);
      else if (!files.some((file) => file.path === path))
        files.push({ path, content: await readFile(resolve(directory, name, path)) });
    }
  }
  await assets();
  const compiled = await compileNativeProfile(layers, { resolveModule: () => true });
  if (
    compiled.diagnostics.length ||
    compiled.entries.some((entry) => entry.group || entry.disabled)
  )
    throw new Error(`Invalid host Bundle Profile: ${name}`);
  const supply = toBundlePackageSupply(files);
  records[name] = {
    supply: {
      ...supply,
      files: supply.files.map((file) => ({
        ...file,
        content:
          file.path === 'package.json' || metadata.runtime.bundle.patch.includes(file.path)
            ? Array.from(file.content)
            : Buffer.from(file.content).toString('base64')
      }))
    },
    entries: compiled.entries,
    platforms: metadata.runtime.bundle.platforms ?? []
  };
}
const target = resolve(root, 'packages/plugins/src/composition/host-bundles.generated.ts');
const output = await format(
  '// Generated from packages/plugins/bundles by build-plugin-bundles.mjs.\n' +
    '// Exact immutable manifests and compiled patches shared by native and Node hosts.\n' +
    'export const hostBundles = ' +
    JSON.stringify(records) +
    ' as const;\n',
  { ...(await resolveConfig(target)), parser: 'typescript' }
);
if (process.argv.includes('--check')) {
  if ((await readFile(target, 'utf8').catch(() => '')) !== output)
    throw new Error('Host Bundle assets are stale; run npm run bundles:build');
} else await writeFile(target, output);
