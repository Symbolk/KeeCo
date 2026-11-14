import { componentAssetLocalization } from '@keeco/contracts';
import { trustedServiceComponent } from './trusted-service.js';
import { contentDigest } from '../formats/util.js';
import type { StandardPluginPackage } from './types.js';

/** Structural handoff consumed by StandardPluginService: no dependency in either direction. */
export function toStandardPackageSupply(pkg: StandardPluginPackage) {
  // A static inspection never grants execution. Only recognized components survive discovery.
  const paths = pkg.files.map((file) => file.path);
  return {
    format: 'agent-plugins' as const,
    packageKey: pkg.name,
    digest: pkg.sourceDigest,
    originalVersion: pkg.originalVersion,
    originalManifest: structuredClone(pkg.originalManifest),
    components: [
      ...trustedServiceComponent(pkg),
      ...pkg.skills.map((skill) => ({
        id: `skill:${skill.name}`,
        kind: 'agent-skill' as const,
        name: skill.name,
        assetPaths: paths.filter(
          (path) => path === 'plugin.json' || path.startsWith(`skills/${skill.name}/`)
        ),
        descriptor: {
          path: skill.path,
          display: componentAssetLocalization(
            pkg.originalManifest,
            'skills',
            skill.name,
            skill.metadata
          ),
          metadata: structuredClone(skill.metadata),
          allowedTools: skill.allowedTools
        }
      })),
      ...pkg.servers.map((server) => ({
        id: `mcp:${server.name}`,
        kind: 'mcp-server' as const,
        name: server.name,
        // MCP can reference sibling assets; owners materialize only this immutable inventory.
        assetPaths: [...paths],
        descriptor: {
          display: componentAssetLocalization(pkg.originalManifest, 'servers', server.name, {
            name: server.name
          }),
          config: structuredClone(server.config),
          paths: structuredClone(server.paths),
          directories: [...pkg.directories]
        }
      }))
    ],
    files: pkg.files.map((file) => ({
      path: file.path,
      content: Uint8Array.from(file.content),
      digest: contentDigest(file.content),
      mediaType: file.mediaType ?? 'application/octet-stream'
    })),
    directories: [...pkg.directories],
    diagnostics: structuredClone(pkg.diagnostics)
  };
}
