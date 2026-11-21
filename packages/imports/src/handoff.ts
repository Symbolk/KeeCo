import { toStandardPackageSupply } from './local-preview/standard/supply.js';
import type { StandardPluginPackage } from './local-preview/standard/types.js';
import type { StandardPackageHandoff } from './standard/adapt.js';
import { contentDigest } from './formats/util.js';
import type { ParsedDependency, ParsedEcosystemPackage } from './local-preview/formats/types.js';

/**
 * P10 install-admission handoff (P11 batch 3): fold a parsed ecosystem
 * package into the registration shape `PluginPlatformService.registerPackage`
 * consumes. Structurally typed on purpose — this package does NOT depend on
 * plugin-platform; the composition root (apps/api) passes the value through.
 *
 * Trust rule: every ecosystem import registers as 'untrusted'. Only the
 * compiled-in first-party allow-list (apps/api trustedPluginModules) may ever
 * be trusted, so an imported bundle can never reach in-process activation.
 */
export interface EcosystemPackageRegistration {
  tenantId: string;
  sourceNamespace: string;
  packageKey: string;
  version: string;
  digest: string;
  kind: string;
  trust: 'untrusted';
  manifest: Record<string, unknown>;
  dependencies: ParsedDependency[];
}

const KIND_BY_SOURCE: Record<ParsedEcosystemPackage['source'], string> = {
  dsh: 'plugin',
  skill: 'skill',
  mcp: 'mcp-server',
  'agent-plugins': 'plugin'
};

export function toPluginPackageRegistration(
  pkg: StandardPluginPackage,
  tenantId: string
): StandardPackageHandoff;
export function toPluginPackageRegistration(
  pkg: ParsedEcosystemPackage,
  tenantId: string
): EcosystemPackageRegistration;
export function toPluginPackageRegistration(
  pkg: ParsedEcosystemPackage | StandardPluginPackage,
  tenantId: string
): EcosystemPackageRegistration | StandardPackageHandoff {
  if ('format' in pkg) {
    const { files, ...metadata } = pkg;
    return {
      kind: 'agent-plugins',
      tenantId,
      trust: 'untrusted',
      executable: false,
      registration: null,
      standardSupply: toStandardPackageSupply(pkg),
      package: {
        ...structuredClone(metadata),
        assets: files.map((file) => ({
          path: file.path,
          digest: contentDigest(file.content),
          sizeBytes: file.content.byteLength
        }))
      }
    };
  }
  return {
    tenantId,
    sourceNamespace: pkg.market,
    packageKey: pkg.name,
    version: pkg.version,
    digest: pkg.sourceDigest,
    kind: KIND_BY_SOURCE[pkg.source],
    trust: 'untrusted',
    manifest: {
      market: pkg.market,
      license: pkg.license,
      ...(pkg.entry !== undefined ? { entry: pkg.entry } : {}),
      capabilities: pkg.capabilities,
      findings: pkg.findings,
      assets: pkg.assets,
      skippedFiles: pkg.skippedFiles
    },
    dependencies: pkg.dependencies
  };
}
