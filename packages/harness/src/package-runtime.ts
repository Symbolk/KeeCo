import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { satisfies, validRange } from 'semver';
import { pluginPackageNameSchema } from '@keeco/contracts';
import {
  buildClosure,
  digestTree,
  ModuleResolver,
  type PackageDescriptor,
  type PackageStore
} from './packages.js';

export interface RuntimeHostPeer {
  readonly name: string;
  readonly version: string;
  /** Trusted composition-root path, never read from an external manifest. */
  readonly directory: string;
}

/** Materialize one fixed Node package graph; retained source trees remain immutable.
 * Host peers resolve to the host's real paths, preserving one Cordis identity. */
export async function preparePackageRuntime(options: {
  store: PackageStore;
  roots: readonly PackageDescriptor[];
  runtimeRoot: string;
  hostPeers: readonly RuntimeHostPeer[];
  mode?: 'release' | 'development';
}): Promise<{
  directory: string;
  resolver: ModuleResolver;
  packages: readonly PackageDescriptor[];
  dispose(): Promise<void>;
}> {
  const graph = await buildClosure(options.store, options.roots);
  const peers = new Map<string, RuntimeHostPeer>();
  for (const peer of options.hostPeers) {
    pluginPackageNameSchema.parse(peer.name);
    if (peers.has(peer.name) || peer.name.startsWith('@deepseek-ai/'))
      throw new Error('Runtime host peer is duplicate or belongs to the upstream kernel');
    const directory = await realpath(peer.directory);
    const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    if (manifest.name !== peer.name || manifest.version !== peer.version)
      throw new Error('Runtime host peer identity mismatch');
    peers.set(peer.name, { ...peer, directory });
  }
  const versions = new Map([
    ...graph.map((pkg) => [pkg.name, pkg.version] as const),
    ...[...peers].map(([name, peer]) => [name, peer.version] as const)
  ]);
  for (const pkg of graph) {
    if (pkg.name.startsWith('@deepseek-ai/') || peers.has(pkg.name))
      throw new Error(
        'Runtime package embeds a host service; use an adapted target with host peers'
      );
    const manifest = JSON.parse(
      await readFile(join(options.store.contentDir(pkg), 'package.json'), 'utf8')
    ) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
      const version = versions.get(name);
      if (!version && manifest.peerDependenciesMeta?.[name]?.optional) continue;
      if (!version || !validRange(range) || !satisfies(version, range, { includePrerelease: true }))
        throw new Error(`Runtime peer ${name}@${range} is not supplied by the fixed graph`);
    }
  }
  const release = await options.store.retain(graph);
  let directory: string | undefined;
  try {
    await mkdir(options.runtimeRoot, { recursive: true });
    directory = await mkdtemp(join(options.runtimeRoot, 'generation-'));
    const nodeModules = join(directory, 'node_modules');
    await mkdir(nodeModules);
    const resolver = new ModuleResolver({
      mode: options.mode ?? 'release',
      packageStore: options.store,
      hostPeers: [...peers.values()].map((peer) => ({
        name: peer.name,
        exactVersion: peer.version
      }))
    });
    for (const pkg of graph) {
      pluginPackageNameSchema.parse(pkg.name);
      const path = join(nodeModules, ...pkg.name.split('/'));
      await cp(options.store.contentDir(pkg), path, {
        recursive: true,
        errorOnExist: true,
        force: false
      });
      if ((await digestTree(path)) !== pkg.contentDigest)
        throw new Error('Runtime package copy differs from its fixed digest');
      await resolver.addPackage(pkg, path);
    }
    for (const peer of peers.values()) {
      const path = join(nodeModules, ...peer.name.split('/'));
      if (peer.name.startsWith('@'))
        await mkdir(join(nodeModules, peer.name.split('/')[0]!), { recursive: true });
      await symlink(peer.directory, path, process.platform === 'win32' ? 'junction' : 'dir');
    }
    let disposed = false;
    const ownedDirectory = directory;
    return {
      directory,
      resolver,
      packages: graph,
      async dispose() {
        if (disposed) return;
        await rm(ownedDirectory, { recursive: true, force: true });
        await release();
        disposed = true;
      }
    };
  } catch (error) {
    if (directory) await rm(directory, { recursive: true, force: true });
    await release();
    throw error;
  }
}
