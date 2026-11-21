import { z } from 'zod';
import type { StandardPluginPackage } from './types.js';
import { contentDigest } from '../formats/bytes.js';

/** Namespaced first-party extension. Inspection never grants trust or executes code. */
const descriptor = z.strictObject({
  abi: z.literal('keeco.trusted-service.v1'),
  entry: z.literal('service.js'),
  sourceDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  publisher: z.string().min(1).max(100),
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  name: z.string().regex(/^[a-z][a-z0-9.-]{0,63}$/)
});
export function trustedServiceComponent(pkg: StandardPluginPackage) {
  const extensions = pkg.originalManifest.extensions as Record<string, unknown> | undefined;
  if (!extensions || !Object.hasOwn(extensions, 'keeco.trusted-service')) return [];
  const value = descriptor.parse(extensions['keeco.trusted-service']);
  const code = pkg.files.find((file) => file.path === value.entry);
  if (
    value.name !== pkg.name ||
    value.version !== pkg.originalVersion ||
    !code ||
    contentDigest(code.content) !== value.sourceDigest
  )
    throw new Error('trusted_service_inventory_mismatch');
  // v1 distribution is one self-contained function body. No undeclared dependency archives.
  if (
    pkg.files.some((file) => !['plugin.json', 'service.js'].includes(file.path)) ||
    pkg.directories.length
  )
    throw new Error('trusted_service_dependency_closure_invalid');
  return [
    {
      id: `service:${value.name}`,
      kind: 'trusted-service' as const,
      name: value.name,
      assetPaths: ['plugin.json', value.entry],
      descriptor: { ...value }
    }
  ];
}
