import { z } from 'zod';

/**
 * HTTP-facing schemas for the plugin platform surface (P10 batch 2). The
 * Idempotency-Key header and expectedControlVersion body field are the
 * legacy concurrency contract; digests/semver are re-validated in the
 * service layer (defense in depth).
 */
export const pluginDependencySchema = z.object({
  sourceNamespace: z.string().min(1).max(128),
  packageKey: z.string().min(1).max(256),
  version: z.string().min(1).max(64).optional(),
  optional: z.boolean().optional()
});

export const pluginPackageRegisterSchema = z.object({
  sourceNamespace: z.string().min(1).max(128),
  packageKey: z.string().min(1).max(256),
  version: z.string().min(1).max(64),
  digest: z.string().min(1).max(128),
  kind: z.string().min(1).max(64),
  trust: z.enum(['trusted', 'untrusted']).optional(),
  manifest: z.record(z.string(), z.unknown()).optional(),
  dependencies: z.array(pluginDependencySchema).max(64).optional()
});

export const pluginInstallSchema = z.object({
  packageId: z.string().min(1),
  scopeKind: z.enum(['tenant', 'workspace', 'user']),
  scopeId: z.string().min(1).max(256).nullable().optional()
});

export const pluginLifecycleSchema = z.object({
  id: z.string().min(1),
  expectedControlVersion: z.number().int().positive(),
  reason: z.string().max(512).optional()
});
