import { componentAssetLocalization } from '@keeco/contracts';
import { trustedServiceComponent } from './trusted-service.js';
import { contentDigest, iconMediaTypes } from '../formats/bytes.js';
import type { StandardPluginPackage, StandardSkill, StandardServer } from './types.js';

export function standardMemberComponents(
  manifest: Record<string, unknown>,
  skills: StandardSkill[],
  servers: StandardServer[],
  paths: string[],
  directories: string[]
) {
  return [
    ...skills.map((skill) => ({
      id: `skill:${skill.name}`,
      kind: 'agent-skill' as const,
      name: skill.name,
      assetPaths: paths.filter(
        (path) => path === 'plugin.json' || path.startsWith(`skills/${skill.name}/`)
      ),
      descriptor: {
        path: skill.path,
        display: componentAssetLocalization(manifest, 'skills', skill.name, skill.metadata),
        metadata: structuredClone(skill.metadata),
        allowedTools: skill.allowedTools
      }
    })),
    ...servers.map((server) => ({
      id: `mcp:${server.name}`,
      kind: 'mcp-server' as const,
      name: server.name,
      // MCP can reference sibling assets; owners materialize only this immutable inventory.
      assetPaths: [...paths],
      descriptor: {
        display: componentAssetLocalization(manifest, 'servers', server.name, {
          name: server.name
        }),
        config: structuredClone(server.config),
        paths: structuredClone(server.paths),
        directories: [...directories]
      }
    }))
  ];
}

/** Structural handoff consumed by StandardPluginService: no dependency in either direction. */
export function toStandardPackageSupply(pkg: StandardPluginPackage) {
  // A static inspection never grants execution. Only recognized components survive discovery.
  const mediaTypes = iconMediaTypes(pkg.originalManifest);
  const paths = pkg.files.map((file) => file.path);
  return {
    format: 'agent-plugins' as const,
    packageKey: pkg.name,
    digest: pkg.sourceDigest,
    originalVersion: pkg.originalVersion,
    originalManifest: structuredClone(pkg.originalManifest),
    components: [
      ...trustedServiceComponent(pkg),
      ...standardMemberComponents(
        pkg.originalManifest,
        pkg.skills,
        pkg.servers,
        paths,
        pkg.directories
      )
    ],
    files: pkg.files.map((file) => ({
      path: file.path,
      content: Uint8Array.from(file.content),
      digest: contentDigest(file.content),
      mediaType: mediaTypes.get(file.path) ?? file.mediaType ?? 'application/octet-stream'
    })),
    directories: [...pkg.directories],
    diagnostics: structuredClone(pkg.diagnostics)
  };
}
