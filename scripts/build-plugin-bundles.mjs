import {
  chmod,
  glob,
  mkdir,
  readFile,
  readdir,
  lstat,
  writeFile,
  rm,
  mkdtemp,
  rename
} from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePluginPackageMetadata, pluginPackagePathSchema } from '@keeco/contracts';
import { compileNativeProfile } from '@keeco/harness';
import { parseBundlePatch } from '@keeco/harness/bundle-patch';
import { importManifestPackage } from '@keeco/imports';
import { build } from 'esbuild';
import { format, resolveConfig } from 'prettier';

const root = fileURLToPath(new URL('../', import.meta.url));
const checkOnly = process.argv.includes('--check');
const modules = resolve(root, 'packages/plugins/src/modules');
const pluginPackage = JSON.parse(
  await readFile(resolve(root, 'packages/plugins/package.json'), 'utf8')
);
const paths = await Array.fromAsync(
  glob(['*/plugin.package.json', '*/*/plugin.package.json'], { cwd: modules })
);
const records = {};
for (const path of paths.sort()) {
  const directory = dirname(resolve(modules, path));
  const sourceManifest = JSON.parse(await readFile(resolve(modules, path), 'utf8'));
  const metadata = parsePluginPackageMetadata(sourceManifest);
  if (metadata.name !== '@keeco/plugins' || !metadata.runtime?.bundle?.entry)
    throw Error('Expected a plugin export: ' + path);
  const name = metadata.runtime.bundle.entry.slice(2);
  const releaseRoot = './dist/releases/' + name + '/';
  for (const [key, entry] of Object.entries(sourceManifest.exports)) {
    const exported = pluginPackage.exports[key];
    if (
      !exported ||
      (entry === './package.json' && exported !== releaseRoot + 'package.json') ||
      (entry['keeco-source'] &&
        exported.import !== releaseRoot + pluginPackagePathSchema.parse(entry.import))
    )
      throw Error('Plugin release does not match its public package export: ' + key);
  }
  // Source-only resolution conditions are for the monorepo. Distribute runnable entries.
  const manifest = globalThis.structuredClone(sourceManifest);
  for (const entry of Object.values(manifest.exports))
    if (typeof entry === 'object') delete entry['keeco-source'];
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  if (Object.hasOwn(records, name)) throw Error('Duplicate builtin package: ' + name);
  const outputs = new Map();
  const entryPoints = Object.values(sourceManifest.exports)
    .filter((entry) => typeof entry === 'object' && 'keeco-source' in entry)
    .map((entry) => [entry['keeco-source'], entry.import]);
  for (const [source, target] of entryPoints) {
    const outputPath = pluginPackagePathSchema.parse(target);
    if (!outputPath.startsWith('dist/') || !manifest.files.includes(outputPath))
      throw Error('Expected a published dist entry: ' + target);
    const result = await build({
      absWorkingDir: root,
      entryPoints: [resolve(directory, pluginPackagePathSchema.parse(source))],
      outfile: resolve(directory, target),
      write: false,
      bundle: true,
      packages: 'external',
      format: 'esm',
      platform: 'node',
      target: 'es2023',
      legalComments: 'inline'
    });
    const content = result.outputFiles[0].contents;
    outputs.set(outputPath, content);
  }
  const files = [{ path: 'package.json', content: manifestBytes }];
  // Only published assets enter the release. Source trees can also contain tests, clients and nested workspaces.
  async function addAsset(path) {
    if (pluginPackagePathSchema.parse(path) !== path)
      throw Error('Invalid published asset: ' + path);
    if (files.some((file) => file.path === path)) return;
    const generated = outputs.get(path);
    if (generated) {
      files.push({ path, content: generated });
      return;
    }
    const source = resolve(directory, path);
    const info = await lstat(source);
    if (info.isDirectory()) {
      for (const file of (await readdir(source, { withFileTypes: true })).sort((a, b) =>
        a.name.localeCompare(b.name, 'en')
      )) {
        if (!(file.isDirectory() || file.isFile()))
          throw Error('Invalid release asset: ' + file.name);
        await addAsset(path + '/' + file.name);
      }
    } else if (info.isFile()) files.push({ path, content: await readFile(source) });
    else throw Error('Bundle assets must be regular files: ' + path);
  }
  for (const asset of new Set([...metadata.runtime.bundle.patch, ...manifest.files]))
    await addAsset(asset);
  if (!manifest.files.includes('keeco.yaml'))
    throw Error('Builtin release must publish keeco.yaml: ' + name);
  const { supply } = importManifestPackage(files);
  const runtime = parsePluginPackageMetadata(supply.originalManifest).runtime;
  const sealed = new Map(supply.files.map((file) => [file.path, file.content]));
  const layers = runtime.bundle.patch.map((path) => {
    const content = sealed.get(path);
    if (!content) throw Error('Missing published Cordis patch: ' + path);
    return {
      origin: { kind: 'bundle', packageName: metadata.packageKey, patchPath: path },
      expressionsApproved: false,
      patches: parseBundlePatch(Buffer.from(content).toString('utf8'), path, false).patches
    };
  });
  const compiled = await compileNativeProfile(layers, {
    resolveModule: (entry) => entry.name === metadata.packageKey
  });
  if (
    compiled.diagnostics.length ||
    compiled.entries.some((entry) => entry.group || entry.disabled)
  )
    throw new Error(`Invalid host Bundle Profile: ${name}`);
  if (
    supply.components.find((part) => part.kind === 'bundle-host')?.descriptor.declaration
      ?.specVersion !== '1.1'
  )
    throw Error('Shipped Bundle requires a 1.1 declaration: ' + name);
  for (const releases of [
    resolve(root, 'packages/plugins/dist/releases'),
    resolve(root, 'dist/plugins')
  ]) {
    if (checkOnly) continue;
    await mkdir(releases, { recursive: true });
    const staging = await mkdtemp(resolve(releases, '.' + name + '-'));
    try {
      for (const { path, content } of supply.files) {
        const target = resolve(staging, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content);
      }
      const target = resolve(releases, name);
      await chmod(staging, 0o755);
      await rm(target, { recursive: true, force: true });
      await rename(staging, target);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  records[name] = {
    supply: {
      ...supply,
      files: supply.files.map((file) => ({
        ...file,
        content:
          file.path === 'package.json'
            ? Array.from(file.content)
            : Buffer.from(file.content).toString('base64')
      }))
    },
    entries: compiled.entries,
    platforms: metadata.runtime.bundle.platforms ?? []
  };
}
// Older incremental builds leave the withdrawn native AppWeave release in the distribution.
if (!checkOnly && !Object.hasOwn(records, 'appweave')) {
  for (const path of ['packages/plugins/dist/releases/appweave', 'dist/plugins/appweave'])
    await rm(resolve(root, path), { recursive: true, force: true });
  // The retired runtime and the current catalog share a directory. Preserve
  // catalog data: an incremental TypeScript build will not emit it again.
  const retired = resolve(root, 'packages/plugins/dist/modules/appweave');
  const entries = await readdir(retired).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const entry of entries) {
    if (entry !== 'catalog-metadata.json')
      await rm(resolve(retired, entry), { recursive: true, force: true });
  }
}
const target = resolve(root, 'packages/plugins/src/composition/host-bundles.generated.ts');
const output = await format(
  '// Generated from the builtin plugin packages by build-plugin-bundles.mjs.\n' +
    '// Exact immutable manifests and compiled patches shared by native and Node hosts.\n' +
    "import type { SerializedHostBundle } from './host-bundle.js';\n" +
    'export const hostBundles: Record<' +
    Object.keys(records)
      .map((key) => JSON.stringify(key))
      .join(' | ') +
    ', SerializedHostBundle> = ' +
    JSON.stringify(records) +
    ';\n',
  { ...(await resolveConfig(target)), parser: 'typescript' }
);
if (checkOnly) {
  if ((await readFile(target, 'utf8').catch(() => '')) !== output)
    throw new Error('Host Bundle assets are stale; run npm run bundles:build');
} else await writeFile(target, output);
