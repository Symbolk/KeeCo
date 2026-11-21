import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  parsePluginPackageMetadata,
  profileBundleManifestPath,
  profileBundlePackageName,
  type PluginDeclaration
} from '@keeco/contracts';
import { parseBundlePatch, mergeBundleDeclaration } from './bundle-patch.js';
import type { PatchOptions } from '@keeco/cordis-plugin-include/portable';
import type { InstalledContent } from './packages.js';
import {
  defaultDeploymentPolicy,
  digestAsset,
  validateLayerPatches,
  type BundlePackageManifest,
  type DeploymentPatchPolicy,
  type ProfileLayer
} from './profile-core.js';
export * from './profile-core.js';

/**
 * Read a bundle package's declared patch files, resolving them relative to
 * the package directory — never the process working directory (C02.2).
 * @returns the layer with parsed patches and the raw asset digest.
 */
export async function loadBundleLayer(
  packageDir: string,
  manifest: BundlePackageManifest,
  policy: DeploymentPatchPolicy = defaultDeploymentPolicy
): Promise<ProfileLayer> {
  const metadata = parsePluginPackageMetadata(manifest);
  const platforms = metadata.runtime?.bundle?.platforms;
  if (
    platforms &&
    !platforms.includes(policy.hostPlatform ?? process.platform) &&
    !(policy.hostRole && platforms.includes(policy.hostRole))
  )
    throw new Error(
      `Bundle ${metadata.packageKey ?? '(unnamed)'} does not support this Host platform`
    );
  const files = metadata.runtime?.bundle?.patch ?? [];
  const root = await realpath(packageDir);
  const patches: PatchOptions[] = [];
  let declaration: PluginDeclaration | undefined;
  const digests: string[] = [];
  for (const file of files) {
    const absolute = await realpath(resolve(root, file));
    if (!absolute.startsWith(`${root}${sep}`))
      throw new Error(`Bundle patch ${JSON.stringify(file)} escapes the package root`);
    const info = await stat(absolute);
    if (!info.isFile() || info.size > 2 * 1024 * 1024)
      throw new Error(`Bundle patch ${JSON.stringify(file)} must be a file of at most 2 MiB`);
    const raw = await readFile(absolute);
    digests.push(digestAsset(raw));
    const parsed = parseBundlePatch(
      new TextDecoder('utf-8', { fatal: true }).decode(raw),
      absolute,
      false
    );
    patches.push(...parsed.patches);
    declaration = mergeBundleDeclaration(declaration, parsed.declaration);
  }
  validateLayerPatches(patches, policy);
  return {
    origin: {
      kind: 'bundle',
      packageName: metadata.packageKey ?? '(unnamed package)',
      patchPath: files.join('+') || '(none)'
    },
    // Reading a third-party Bundle does not approve executable configuration.
    expressionsApproved: false,
    ...(declaration ? { declaration } : {}),
    patches,
    ...(digests.length ? { assetDigest: digestAsset(Buffer.from(digests.join('\n'))) } : {})
  };
}

/** A Profile selects Bundle layers explicitly; installing a code dependency never enables it. */
export async function loadPackageProfileLayers(
  root: InstalledContent,
  closure: readonly InstalledContent[],
  policy: DeploymentPatchPolicy = defaultDeploymentPolicy
): Promise<ProfileLayer[]> {
  const read = async (pkg: InstalledContent) => {
    const raw = await readFile(resolve(pkg.directory, 'package.json'), 'utf8');
    const manifest: unknown = JSON.parse(raw);
    const parsed = parsePluginPackageMetadata(manifest);
    if (parsed.name !== pkg.descriptor.name || parsed.version !== pkg.descriptor.version)
      throw new Error('Sealed package metadata identity mismatch');
    return { manifest: manifest as BundlePackageManifest, parsed };
  };
  const { manifest, parsed } = await read(root);
  if (!parsed.runtime) throw new Error('Installation requires Bundle/Profile metadata');
  const byName = new Map<string, InstalledContent>();
  for (const pkg of closure) {
    if (byName.has(pkg.descriptor.name)) throw new Error('Profile closure has duplicate packages');
    byName.set(pkg.descriptor.name, pkg);
  }
  const layers: ProfileLayer[] = [];
  for (const name of parsed.runtime.profile?.bundles ?? []) {
    const selected = byName.get(profileBundlePackageName(name));
    if (!selected) throw new Error(`Profile Bundle ${name} is outside the fixed package closure`);
    const parent = await read(selected);
    const path = profileBundleManifestPath(name, parent.manifest);
    let directory = selected.directory;
    let manifest = parent.manifest;
    if (path !== 'package.json') {
      const root = await realpath(directory);
      const file = await realpath(resolve(root, path));
      if (!file.startsWith(root + sep))
        throw new Error('Bundle manifest escapes the pinned package');
      directory = dirname(file);
      manifest = JSON.parse(await readFile(file, 'utf8')) as BundlePackageManifest;
    }
    const bundle = parsePluginPackageMetadata(manifest);
    if (!bundle.runtime?.bundle || bundle.packageKey !== name)
      throw new Error(`Profile selection ${name} is not a Bundle`);
    layers.push(await loadBundleLayer(directory, manifest, policy));
  }
  if (parsed.runtime.bundle) layers.push(await loadBundleLayer(root.directory, manifest, policy));
  return layers;
}
