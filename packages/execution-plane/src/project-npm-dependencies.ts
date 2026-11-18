import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

/** Package archives are supplied by the trusted environment owner, never model argv. */
export interface NpmDependencyArchive {
  integrity: string;
  bytes: Uint8Array;
}
export interface NpmDependencySnapshot {
  nativeTarget?: string;
  root: string;
  packageDigest: string;
  lockDigest: string;
  digest: string;
  archives: readonly NpmDependencyArchive[];
}
export interface NpmDependencyPlan extends Omit<NpmDependencySnapshot, 'archives'> {
  packages: readonly { integrity: string; url: string }[];
}

export const npmDependencyLimits = {
  archives: 4096,
  archiveBytes: 64 * 1024 * 1024,
  totalBytes: 768 * 1024 * 1024,
  chunkBytes: 48 * 1024
} as const;
export const npmDependencyPolicy = 'npm-ci-offline-ignore-scripts-v1';
export const sha256 = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');

export function validateNpmDependencyRoot(root: string): void {
  if (
    typeof root !== 'string' ||
    root.length > 512 ||
    (root &&
      (root.includes('\\') ||
        root.includes('\0') ||
        !root.split('/').every((part) => part && part !== '.' && part !== '..')))
  )
    throw new Error('npm_dependency_root_invalid');
}

export function npmIntegrity(value: unknown): { algorithm: string; digest: string } {
  if (typeof value !== 'string') throw new Error('npm_dependency_integrity_required');
  const match = /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('npm_dependency_integrity_invalid');
  const bytes = Buffer.from(match[2]!, 'base64');
  const length = { sha512: 64, sha384: 48, sha256: 32, sha1: 20 }[match[1]!];
  if (bytes.length !== length || bytes.toString('base64') !== match[2])
    throw new Error('npm_dependency_integrity_invalid');
  return { algorithm: match[1]!, digest: match[2]! };
}

function supportsTarget(constraint: unknown, value: string) {
  if (!Array.isArray(constraint)) return true;
  if (constraint.includes('!' + value)) return false;
  return (
    constraint.includes('any') ||
    constraint.includes(value) ||
    constraint.every((item) => typeof item === 'string' && item.startsWith('!'))
  );
}

/** npm owns dependency resolution, workspace links and manifest/lock consistency. */
export function inspectNpmDependencies(
  input: {
    root?: string;
    packageJson: Uint8Array;
    lockfile: Uint8Array;
  },
  native = false
): NpmDependencyPlan {
  const root = input.root ?? '';
  validateNpmDependencyRoot(root);
  const manifest: unknown = JSON.parse(Buffer.from(input.packageJson).toString('utf8'));
  const lock: unknown = JSON.parse(Buffer.from(input.lockfile).toString('utf8'));
  if (!isRecord(manifest) || !isRecord(lock)) throw new Error('npm_dependency_manifest_invalid');
  if (lock.lockfileVersion !== 2 && lock.lockfileVersion !== 3)
    throw new Error('npm_dependency_lock_version_unsupported');
  if (!isRecord(lock.packages) || !isRecord(lock.packages['']))
    throw new Error('npm_dependency_lock_packages_required');
  const required = new Map<string, string>();
  let targetSpecific = false;
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (!isRecord(entry)) throw new Error('npm_dependency_lock_entry_invalid');
    if (!location || !location.split('/').includes('node_modules') || entry.link === true) continue;
    // Registry tarballs only in this transport. Local links are installed by npm
    // from the source snapshot; Git and other transports need their own owner.
    if (typeof entry.resolved === 'string' && entry.resolved.startsWith('file:')) {
      const relative = entry.resolved.slice(5);
      // Only ordinary in-tree directory paths. npm installs these from the verified source.
      if (
        !relative ||
        !relative
          .split('/')
          .every((part) => /^[a-zA-Z0-9_@.-]+$/.test(part) && part !== '.' && part !== '..')
      )
        throw new Error('npm_dependency_transport_unsupported');
      continue;
    }
    if (typeof entry.resolved !== 'string' || !entry.resolved.startsWith('https://'))
      throw new Error('npm_dependency_transport_unsupported');
    npmIntegrity(entry.integrity);
    if (
      native &&
      entry.optional === true &&
      (!supportsTarget(entry.os, process.platform) || !supportsTarget(entry.cpu, process.arch))
    ) {
      targetSpecific = true;
      continue;
    }
    required.set(entry.integrity as string, entry.resolved);
  }
  if (required.size > npmDependencyLimits.archives)
    throw new Error('npm_dependency_limit_exceeded');
  const packageDigest = sha256(input.packageJson),
    lockDigest = sha256(input.lockfile);
  const nativeTarget = targetSpecific ? process.platform + '-' + process.arch : undefined;
  return {
    ...(nativeTarget ? { nativeTarget } : {}),
    root,
    packageDigest,
    lockDigest,
    digest: sha256(
      JSON.stringify([
        npmDependencyPolicy,
        root,
        packageDigest,
        lockDigest,
        ...(nativeTarget ? [nativeTarget] : [])
      ])
    ),
    packages: [...required].map(([integrity, url]) => ({ integrity, url }))
  };
}

export function createNpmDependencySnapshot(
  input: {
    root?: string;
    packageJson: Uint8Array;
    lockfile: Uint8Array;
    archives: readonly NpmDependencyArchive[];
  },
  native = false
): NpmDependencySnapshot {
  const plan = inspectNpmDependencies(input, native);
  const required = new Set(plan.packages.map((entry) => entry.integrity));
  if (input.archives.length > npmDependencyLimits.archives)
    throw new Error('npm_dependency_limit_exceeded');
  const received = new Set<string>();
  let total = 0;
  for (const archive of input.archives) {
    const integrity = npmIntegrity(archive.integrity);
    if (!required.has(archive.integrity) || received.has(archive.integrity))
      throw new Error('npm_dependency_archive_unexpected');
    if (
      !archive.bytes.length ||
      archive.bytes.length > npmDependencyLimits.archiveBytes ||
      (total += archive.bytes.length) > npmDependencyLimits.totalBytes
    )
      throw new Error('npm_dependency_limit_exceeded');
    if (createHash(integrity.algorithm).update(archive.bytes).digest('base64') !== integrity.digest)
      throw new Error('npm_dependency_integrity_mismatch');
    received.add(archive.integrity);
  }
  if (received.size !== required.size) throw new Error('npm_dependency_archive_missing');
  const { packages: _packages, ...binding } = plan;
  return {
    ...binding,
    archives: input.archives
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function validateSandboxDependencies(
  directory: string,
  dependencies: NpmDependencySnapshot,
  signal: AbortSignal,
  native = false
) {
  validateNpmDependencyRoot(dependencies.root);
  const root = join(directory, dependencies.root);
  const actual = createNpmDependencySnapshot(
    {
      root: dependencies.root,
      packageJson: await readFile(join(root, 'package.json'), { signal: signal }),
      lockfile: await readFile(join(root, 'package-lock.json'), { signal: signal }),
      archives: dependencies.archives
    },
    native && !!dependencies.nativeTarget
  );
  if (actual.digest !== dependencies.digest) throw new Error('npm_dependency_source_changed');
}
