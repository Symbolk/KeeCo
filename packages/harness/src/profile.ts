import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { parsePluginPackageMetadata } from '@keeco/contracts';
import type { PatchOptions } from '@keeco/cordis-plugin-include/portable';
import type { InstalledContent } from './packages.js';
import {
  defaultDeploymentPolicy,
  digestAsset,
  parsePatchDocument,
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
    throw new Error(`Bundle ${metadata.name ?? '(unnamed)'} does not support this Host platform`);
  const files = metadata.runtime?.bundle?.patch ?? [];
  const root = await realpath(packageDir);
  const patches: PatchOptions[] = [];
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
    patches.push(...parsePatchDocument(raw.toString('utf8'), absolute, false));
  }
  validateLayerPatches(patches, policy);
  return {
    origin: {
      kind: 'bundle',
      packageName: metadata.name ?? '(unnamed package)',
      patchPath: files.join('+') || '(none)'
    },
    // Reading a third-party Bundle does not approve executable configuration.
    expressionsApproved: false,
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
    const selected = byName.get(name);
    if (!selected) throw new Error(`Profile Bundle ${name} is outside the fixed package closure`);
    const bundle = await read(selected);
    if (!bundle.parsed.runtime?.bundle)
      throw new Error(`Profile selection ${name} is not a Bundle`);
    layers.push(await loadBundleLayer(selected.directory, bundle.manifest, policy));
  }
  if (parsed.runtime.bundle) layers.push(await loadBundleLayer(root.directory, manifest, policy));
  return layers;
}
