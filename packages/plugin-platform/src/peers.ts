import { satisfies, validRange, valid } from 'semver';
import { PluginPlatformError } from './types.js';
import type { PluginPackageRecord } from './types.js';

/** Validate package.json-style peer ranges against this process before install or activation. */
export function assertCompatiblePeers(
  pkg: PluginPackageRecord,
  hostVersions: Readonly<Record<string, string>>
): void {
  const declared = pkg.manifest['peerDependencies'];
  if (declared === undefined) return;
  if (!declared || typeof declared !== 'object' || Array.isArray(declared))
    throw new PluginPlatformError('plugin_peer_conflict', 'peerDependencies must be an object');
  const optional = pkg.manifest['peerDependenciesMeta'];
  if (
    optional !== undefined &&
    (!optional || typeof optional !== 'object' || Array.isArray(optional))
  )
    throw new PluginPlatformError('plugin_peer_conflict', 'peerDependenciesMeta must be an object');
  for (const [name, range] of Object.entries(declared)) {
    if (typeof range !== 'string' || !validRange(range))
      throw new PluginPlatformError('plugin_peer_conflict', `invalid peer range for ${name}`);
    const host = hostVersions[name];
    const metadata = (optional as Record<string, unknown> | undefined)?.[name];
    const isOptional =
      metadata !== null &&
      typeof metadata === 'object' &&
      (metadata as Record<string, unknown>)['optional'] === true;
    if (host === undefined && isOptional) continue;
    if (!host || !valid(host) || !satisfies(host, range))
      throw new PluginPlatformError(
        'plugin_peer_conflict',
        `package ${pkg.sourceNamespace}/${pkg.packageKey}@${pkg.version} requires ${name}@${range}; host has ${host ?? '(missing)'}`
      );
  }
}
