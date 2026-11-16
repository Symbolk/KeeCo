import { z } from 'zod';

export const pluginEntityIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

/** Ownership is supplied by the authenticated host, never by a package. */
export const pluginOwnerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('local-owner'), id: pluginEntityIdSchema }),
  z.strictObject({ kind: z.literal('enterprise'), id: pluginEntityIdSchema }),
  z.strictObject({ kind: z.literal('team'), id: pluginEntityIdSchema }),
  z.strictObject({ kind: z.literal('platform'), id: pluginEntityIdSchema }),
  z.strictObject({
    kind: z.literal('account'),
    id: z.union([pluginEntityIdSchema, z.string().regex(/^acct:[A-Za-z0-9_-]{1,200}$/)])
  })
]);
export type PluginOwner = z.infer<typeof pluginOwnerSchema>;

export function pluginOwnerKey(owner: PluginOwner): string {
  const parsed = pluginOwnerSchema.parse(owner);
  return `${parsed.kind}:${parsed.id}`;
}

export const pluginDigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
/** A live contribution, sealed by the installation owner and never supplied by plugin arguments. */
export const pluginComponentBindingSchema = z.strictObject({
  installationId: pluginEntityIdSchema,
  packageId: pluginEntityIdSchema,
  packageKey: z.string().min(1).max(214),
  packageDigest: pluginDigestSchema,
  controlVersion: z.number().int().positive(),
  componentId: z.string().min(1).max(214),
  resourceId: pluginEntityIdSchema
});
export type PluginComponentBinding = z.infer<typeof pluginComponentBindingSchema>;

export const pluginPackageNameSchema = z
  .string()
  .min(1)
  .max(214)
  .regex(/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/);

/** Portable package paths are normalized without resolving against process cwd. */
export const pluginPackagePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .transform((path) => (path.startsWith('./') ? path.slice(2) : path))
  .refine(
    (path) =>
      !/[\\:%]/u.test(path) &&
      [...path].every(
        (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
      ) &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'Expected a contained package-relative path'
  );

const bundleSchema = z.strictObject({
  /** Sealed GET contracts executed on a browser resource selected in the current Session. */
  browserReads: pluginPackagePathSchema.optional(),
  browserPages: pluginPackagePathSchema.optional(),
  platforms: z.array(z.string().min(1)).min(1).optional(),
  patch: z.union([
    pluginPackagePathSchema.transform((path) => [path]),
    z.array(pluginPackagePathSchema).min(1).max(256)
  ])
});
const profileSchema = z.strictObject({
  bundles: z
    .array(pluginPackageNameSchema)
    .max(1024)
    .refine((names) => new Set(names).size === names.length, 'Duplicate Bundle selection')
    .default([])
});
const clientSchema = z.strictObject({
  platform: z.string().min(1).max(80),
  inject: z.array(pluginPackageNameSchema).max(256).optional(),
  immediately: z.boolean().optional(),
  external: z.array(z.string().min(1).max(214)).max(256).optional()
});

export const pluginRuntimeMetadataSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    bundle: bundleSchema.optional(),
    profile: profileSchema.optional(),
    client: clientSchema.optional()
  })
  .refine((value) => value.bundle !== undefined || value.profile !== undefined, {
    message: 'Runtime metadata requires a Bundle or Profile'
  });
export type PluginRuntimeMetadata = z.infer<typeof pluginRuntimeMetadataSchema>;

export interface PluginPackageMetadata {
  readonly name?: string;
  /** Original publisher version; Agent Plugins versions need not be SemVer. */
  readonly version?: string;
  readonly runtime?: PluginRuntimeMetadata;
  readonly format: 'keeco' | 'dsh' | 'package';
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${path} must be an object`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new Error(`${path} must be a plain object`);
  return value as Record<string, unknown>;
}

/** Read metadata only. This does not load code, trust publishers or grant permissions. */
export function parsePluginPackageMetadata(value: unknown): PluginPackageMetadata {
  const manifest = record(value, 'package.json');
  const name =
    manifest.name === undefined ? undefined : pluginPackageNameSchema.parse(manifest.name);
  const version =
    manifest.version === undefined ? undefined : z.string().min(1).max(512).parse(manifest.version);
  const own = manifest.keeco === undefined ? undefined : record(manifest.keeco, 'keeco').runtime;
  const native = own === undefined ? undefined : pluginRuntimeMetadataSchema.parse(own);
  let upstream: PluginRuntimeMetadata | undefined;
  if (manifest.dsh !== undefined) {
    const dsh = record(manifest.dsh, 'dsh');
    if (dsh.manifestVersion !== undefined && dsh.manifestVersion !== 1)
      throw new Error('Unsupported dsh.manifestVersion');
    if (dsh.bundle !== undefined || dsh.profile !== undefined) {
      // DSH owns its other metadata fields. Only the assembly fields are normalized here.
      const bundle = dsh.bundle === undefined ? undefined : record(dsh.bundle, 'dsh.bundle');
      const profile = dsh.profile === undefined ? undefined : record(dsh.profile, 'dsh.profile');
      upstream = pluginRuntimeMetadataSchema.parse({
        schemaVersion: 1,
        ...(bundle
          ? {
              bundle: {
                patch: bundle.patch,
                ...(bundle.platforms === undefined ? {} : { platforms: bundle.platforms })
              }
            }
          : {}),
        ...(profile ? { profile: { bundles: profile.bundles } } : {}),
        ...(dsh.client === undefined ? {} : { client: dsh.client })
      });
    }
  }
  if (native && upstream) {
    for (const field of ['bundle', 'profile', 'client'] as const) {
      if (
        native[field] !== undefined &&
        upstream[field] !== undefined &&
        JSON.stringify(native[field]) !== JSON.stringify(upstream[field])
      )
        throw new Error(`Conflicting keeco.runtime.${field} and dsh.${field}`);
    }
  }
  const runtime = native && upstream ? { ...upstream, ...native } : (native ?? upstream);
  return {
    ...(name === undefined ? {} : { name }),
    ...(version === undefined ? {} : { version }),
    ...(runtime === undefined ? {} : { runtime }),
    format: native ? 'keeco' : upstream ? 'dsh' : 'package'
  };
}

export type PluginFormat = 'bundle' | 'agent-plugins';
export type PluginTargetHost = 'keeco' | 'dsh';

export type PluginAcquisitionSource =
  | { readonly type: 'npm'; readonly registry?: string }
  | { readonly type: 'git'; readonly url: string; readonly commit: string; readonly path?: string };

export interface PluginPackageRequest {
  readonly name: string;
  readonly version: string;
  readonly source: PluginAcquisitionSource;
}

/** Source identity and target code identity are intentionally separate. */
export interface PluginTargetArtifact {
  readonly sourceDigest: string;
  readonly targetDigest: string;
  readonly target: PluginTargetHost;
  readonly adapterVersion: string;
  readonly contractVersions: Readonly<Record<string, string>>;
  readonly dependencyLockDigest: string;
}

export interface PluginCompatibilityFinding {
  readonly path: string;
  readonly code: string;
  readonly message: string;
  readonly severity: 'warning' | 'error';
}

export type PluginContributionStatus = 'disabled' | 'preparing' | 'active' | 'failed' | 'releasing';

/** Authenticated projection of an approved, immutable browser artifact. */
export const pluginClientModuleSchema = z
  .object({
    installationId: pluginEntityIdSchema,
    moduleId: z.string().min(1).max(214),
    version: z.string().min(1).max(512),
    generation: z.string().min(1).max(512),
    format: z.enum(['keeco-client-v1', 'dsh-client-v1']),
    entry: pluginPackagePathSchema,
    assets: z
      .array(
        z
          .object({
            path: pluginPackagePathSchema,
            url: z.string().startsWith('/api/v1/plugins/client-assets/'),
            integrity: z.string().regex(/^sha256-[A-Za-z0-9+/]{43}=$/),
            kind: z.enum(['script', 'resource'])
          })
          .strict()
      )
      .min(1)
      .max(1024),
    dependencies: z.array(z.string().min(1)).max(128),
    external: z.array(z.string().min(1)).max(128)
  })
  .strict();
export type PluginClientModule = z.infer<typeof pluginClientModuleSchema>;

const bundleLockPackageSchema = z.strictObject({
  name: pluginPackageNameSchema,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/),
  contentDigest: z.string().regex(/^[a-f0-9]{64}$/),
  dependencies: z.record(pluginPackageNameSchema, z.string().min(1))
});
/** A portable, immutable package closure. This inventory is part of the approved revision digest. */
export const bundleClosureSchema = z.strictObject({
  version: z.literal(1),
  root: bundleLockPackageSchema,
  packages: z
    .array(
      bundleLockPackageSchema.extend({ prefix: z.string().regex(/^\.keeco-packages\/p\d+\/$/) })
    )
    .max(128)
});
export type BundleClosure = z.infer<typeof bundleClosureSchema>;
