/**
 * Native DSH Bundle/Profile compilation (handoff C02).
 *
 * KeeCo composes Cordis Loader entry lists with the SAME patch semantics the
 * upstream Include package applies at boot: `applyEntryPatches` over an empty
 * root, layers applied in order, `!!js` scalars kept as expression nodes the
 * Loader evaluates at activation. This module never evaluates expressions and
 * never imports plugin code — it produces immutable, source-attributed parse
 * results that a publication can lock and a later process can rebuild.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import {
  applyEntryPatches,
  entryListSchema,
  type PatchOptions
} from '@keeco/cordis-plugin-include';
import { cloneLoaderConfig, type EntryOptions } from '@keeco/cordis-plugin-loader';
import * as yaml from 'js-yaml';

/** Bumped whenever the compilation semantics below change; locked into digests. */
export const PROFILE_COMPILER_VERSION = 'keeco-harness-profile-1';

/** Minimal `dsh` metadata of a DSH package manifest KeeCo consumes. */
export interface DshPackageMetadata {
  readonly dsh?: {
    readonly bundle?: {
      /** One patch file, or an ordered list applied in order. */
      readonly patch?: string | readonly string[];
    };
    readonly profile?: {
      readonly bundles?: readonly string[];
    };
  };
}

/** Where one patch layer came from; recorded per entry for diagnostics. */
export type ProfileLayerOrigin =
  | { readonly kind: 'bundle'; readonly packageName: string; readonly patchPath: string }
  | { readonly kind: 'deployment'; readonly label: string }
  | { readonly kind: 'installation'; readonly installationId: string }
  /** Legacy KeeCo `tlaic.plugin.release/v1`-era composition; never native. */
  | { readonly kind: 'legacy'; readonly label: string };

/** One composed layer with its provenance and trust classification. */
export interface ProfileLayer {
  readonly origin: ProfileLayerOrigin;
  /**
   * Whether this layer may carry `!!js` executable config expressions. Only
   * approved deployment config can; market-imported metadata cannot.
   */
  readonly expressionsApproved: boolean;
  readonly patches: readonly PatchOptions[];
  /** Digest of the raw asset this layer was parsed from, when file-backed. */
  readonly assetDigest?: string;
}

/** Explicit deployment policy over upstream-allowed patch features (C02.5). */
export interface DeploymentPatchPolicy {
  /** Patch fields KeeCo refuses even though Include supports them. */
  readonly forbiddenPatchFields?: readonly string[];
}

export const defaultDeploymentPolicy: DeploymentPatchPolicy = {};

export type ProfileDiagnosticSeverity = 'info' | 'warning' | 'error';

export interface ProfileDiagnostic {
  readonly severity: ProfileDiagnosticSeverity;
  readonly code:
    | 'patch-skipped'
    | 'expression-rejected'
    | 'policy-rejected'
    | 'duplicate-id'
    | 'module-unresolvable'
    | 'role-unassigned'
    | 'required-service-missing'
    | 'invalid-patch';
  readonly message: string;
  readonly origin?: ProfileLayerOrigin;
  readonly entryId?: string;
}

/** Patch fields Include itself understands; anything else is already invalid upstream. */
const nativePatchFields = new Set([
  'id',
  'insert',
  'name',
  'config',
  'group',
  'disabled',
  'inject',
  'intercept',
  'isolate'
]);

/**
 * Read a bundle package's declared patch files, resolving them relative to
 * the package directory — never the process working directory (C02.2).
 * @returns the layer with parsed patches and the raw asset digest.
 */
export async function loadBundleLayer(
  packageDir: string,
  manifest: DshPackageMetadata,
  policy: DeploymentPatchPolicy = defaultDeploymentPolicy
): Promise<ProfileLayer> {
  const bundle = manifest.dsh?.bundle;
  const declared = bundle?.patch;
  const files =
    declared === undefined
      ? []
      : typeof declared === 'string'
        ? [declared]
        : Array.isArray(declared) && declared.every((f) => typeof f === 'string')
          ? [...declared]
          : fail('dsh.bundle.patch must be a file path or a list of file paths');
  const patches: PatchOptions[] = [];
  const digests: string[] = [];
  for (const file of files) {
    if (isAbsolute(file) || file.includes('..'))
      fail(`dsh.bundle.patch entry ${JSON.stringify(file)} must be a package-relative path`);
    const absolute = resolve(packageDir, file);
    const raw = await readFile(absolute);
    digests.push(digestAsset(raw));
    patches.push(...parsePatchDocument(raw.toString('utf8'), absolute, true));
  }
  validateLayerPatches(patches, policy);
  return {
    origin: {
      kind: 'bundle',
      packageName: manifestName(manifest),
      patchPath: files.join('+') || '(none)'
    },
    // A bundle's own patch files are authored deployment config: expressions allowed.
    expressionsApproved: true,
    patches,
    ...(digests.length ? { assetDigest: digestAsset(Buffer.from(digests.join('\n'))) } : {})
  };
}

function manifestName(manifest: DshPackageMetadata): string {
  const named = manifest as DshPackageMetadata & { name?: string };
  return typeof named.name === 'string' ? named.name : '(unnamed package)';
}

function fail(message: string): never {
  throw new Error(message);
}

/** Parse one YAML/JSON patch document into patch options. */
export function parsePatchDocument(
  text: string,
  sourceLabel: string,
  expressionsAllowed: boolean
): PatchOptions[] {
  let parsed: unknown;
  try {
    parsed = yaml.load(text, { schema: entryListSchema });
  } catch (error) {
    throw new Error(`invalid patch document ${sourceLabel}: ${String(error)}`, { cause: error });
  }
  if (parsed === undefined || parsed === null) return [];
  if (!Array.isArray(parsed))
    throw new Error(`patch document ${sourceLabel} must be a top-level list`);
  const patches = parsed as PatchOptions[];
  if (!expressionsAllowed) {
    for (const patch of patches) rejectExpressions(patch, sourceLabel);
  }
  return cloneLoaderConfig(patches);
}

/** Recursively refuse `!!js` expression nodes outside approved layers (C02.7). */
function rejectExpressions(value: unknown, sourceLabel: string): void {
  if (value !== null && typeof value === 'object' && Object.hasOwn(value, '__jsExpr'))
    throw new Error(
      `executable config expression in ${sourceLabel}: not allowed outside approved deployment config`
    );
  if (Array.isArray(value)) {
    for (const item of value) rejectExpressions(item, sourceLabel);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) rejectExpressions(item, sourceLabel);
  }
}

/** Enforce deployment policy over fields Include would accept (C02.5). */
export function validateLayerPatches(
  patches: readonly PatchOptions[],
  policy: DeploymentPatchPolicy
): void {
  const forbidden = new Set(policy.forbiddenPatchFields ?? []);
  for (const patch of patches) {
    for (const key of Object.keys(patch)) {
      if (!nativePatchFields.has(key))
        throw new Error(`patch field ${JSON.stringify(key)} is not a native Include patch field`);
      if (forbidden.has(key))
        throw new Error(`patch field ${JSON.stringify(key)} is refused by deployment policy`);
    }
  }
}

/** Hook contract the caller supplies to detect unresolvable rows (C02.11). */
export type ModuleResolutionProbe = (entry: EntryOptions) => boolean | Promise<boolean>;

/** Options for {@link compileNativeProfile}. */
export interface CompileProfileOptions {
  readonly policy?: DeploymentPatchPolicy;
  /** Returns true when the module for an entry is resolvable in the package closure. */
  readonly resolveModule?: ModuleResolutionProbe;
  /** Returns the assigned role for an entry, or undefined when unassigned (C02.11). */
  readonly assignRole?: (entry: EntryOptions) => string | undefined;
  /** Roles whose entries are required for the compilation to be usable. */
  readonly requiredRoles?: readonly string[];
}

/** Layered composition result with per-entry provenance and stable identity. */
export interface CompiledProfile {
  /** The composed entry list, exactly what a Loader would mount. */
  readonly entries: readonly EntryOptions[];
  readonly diagnostics: readonly ProfileDiagnostic[];
  /** Every layer that touched an entry, outermost last. */
  readonly origins: ReadonlyMap<string, readonly ProfileLayerOrigin[]>;
  /** Normalizable identity for this parse; changes whenever any input asset changes. */
  readonly identity: ProfileIdentity;
}

/** Immutable identity of one profile parse (C02.8). */
export interface ProfileIdentity {
  readonly compilerVersion: string;
  /** Digest over layer order, sources, asset digests, and canonical patches. */
  readonly digest: string;
  readonly layers: readonly {
    readonly origin: ProfileLayerOrigin;
    readonly assetDigest?: string;
    readonly patchesDigest: string;
  }[];
}

/**
 * Compose layers into the effective entry list using the native Include
 * semantics. Bundle layers come first, then deployment, then installation
 * overlays — the caller encodes the order, this function applies it and
 * records where every entry and skip came from.
 */
export async function compileNativeProfile(
  layers: readonly ProfileLayer[],
  options: CompileProfileOptions = {}
): Promise<CompiledProfile> {
  const policy = options.policy ?? defaultDeploymentPolicy;
  const diagnostics: ProfileDiagnostic[] = [];
  const origins = new Map<string, ProfileLayerOrigin[]>();
  const layerIdentities: {
    origin: ProfileLayerOrigin;
    assetDigest?: string;
    patchesDigest: string;
  }[] = [];
  let entries: EntryOptions[] = [];
  for (const layer of layers) {
    validateLayerPatches(layer.patches, policy);
    if (!layer.expressionsApproved) {
      for (const patch of layer.patches)
        rejectExpressions(patch, `layer ${JSON.stringify(layer.origin)}`);
    }
    const warns: string[] = [];
    entries = applyEntryPatches(
      entries,
      cloneLoaderConfig([...layer.patches]),
      (message, ...args) => {
        let index = 0;
        warns.push(message.replace(/%C/g, () => JSON.stringify(args[index++])));
      }
    );
    for (const message of warns)
      diagnostics.push({
        severity: 'warning',
        code: 'patch-skipped',
        message,
        origin: layer.origin
      });
    layerIdentities.push({
      origin: layer.origin,
      ...(layer.assetDigest !== undefined ? { assetDigest: layer.assetDigest } : {}),
      patchesDigest: digestCanonical(layer.patches)
    });
  }
  // Re-derive per-entry provenance by replaying inserts: the native composer
  // indexes inserts as they are added, so the final order of ids matches the
  // order their creating patch appended them.
  const insertedOrder: { id: string; origin: ProfileLayerOrigin }[] = [];
  for (const layer of layers) {
    for (const patch of layer.patches) {
      if (patch.insert !== undefined) {
        for (const row of patch.insert)
          insertedOrder.push({ id: String(row.id), origin: layer.origin });
      }
    }
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      diagnostics.push({
        severity: 'error',
        code: 'duplicate-id',
        message: `duplicate entry id ${entry.id}`,
        entryId: entry.id
      });
      continue;
    }
    seen.add(entry.id);
    origins.set(entry.id, []);
  }
  for (const { id, origin } of insertedOrder) {
    const chain = origins.get(id);
    if (chain) chain.push(origin);
  }
  if (options.resolveModule) {
    for (const entry of entries) {
      const ok = await options.resolveModule(entry);
      if (!ok)
        diagnostics.push({
          severity: 'error',
          code: 'module-unresolvable',
          message: `entry ${entry.id} module ${entry.name} is not resolvable in the package closure`,
          entryId: entry.id
        });
    }
  }
  if (options.assignRole) {
    const assigned = new Map<string, number>();
    for (const entry of entries) {
      const role = options.assignRole(entry);
      if (role === undefined) {
        diagnostics.push({
          severity: 'error',
          code: 'role-unassigned',
          message: `entry ${entry.id} (${entry.name}) is not assigned to any runtime role`,
          entryId: entry.id
        });
      } else {
        assigned.set(role, (assigned.get(role) ?? 0) + 1);
      }
    }
    for (const role of options.requiredRoles ?? []) {
      if (!assigned.has(role)) {
        diagnostics.push({
          severity: 'error',
          code: 'required-service-missing',
          message: `required role ${role} has no entries after composition`
        });
      }
    }
  }
  const identity: ProfileIdentity = {
    compilerVersion: PROFILE_COMPILER_VERSION,
    digest: digestCanonical({ layers: layerIdentities }),
    layers: layerIdentities
  };
  return { entries, diagnostics, origins, identity };
}

/**
 * Legacy KeeCo composition migration (C02.6, C02.12). The old format's
 * semantics — duplicate ids rejected, id-targeted patches must match — are
 * enforced BEFORE conversion so nothing silently degrades to the native
 * warn-and-skip behavior. The result is a native layer explicitly labeled
 * legacy: it never displays as a current DSH Bundle.
 */
export interface LegacyCompositionEntry {
  readonly id: string;
  readonly name: string;
  readonly config?: unknown;
  readonly disabled?: boolean;
  readonly isolate?: Readonly<Record<string, true | string>>;
}

export interface LegacyCompositionPatch {
  readonly id?: string;
  readonly name?: string;
  readonly insert?: readonly LegacyCompositionEntry[];
  readonly disabled?: boolean | null;
  readonly config?: unknown;
  readonly isolate?: Readonly<Record<string, true | string>>;
}

export function legacyCompositionToLayer(
  base: readonly LegacyCompositionEntry[],
  patches: readonly LegacyCompositionPatch[],
  label = 'keeco-legacy-composition'
): ProfileLayer {
  const nativePatches: PatchOptions[] = [];
  const ids = new Set<string>();
  const track = (entry: LegacyCompositionEntry): void => {
    if (typeof entry.id !== 'string' || entry.id === '')
      throw new Error('legacy composition entry requires an id');
    if (ids.has(entry.id)) throw new Error(`duplicate legacy composition id ${entry.id}`);
    ids.add(entry.id);
  };
  for (const entry of base) track(entry);
  if (base.length)
    nativePatches.push({ insert: cloneLoaderConfig([...base]) } as unknown as PatchOptions);
  for (const patch of patches) {
    const keys = Object.keys(patch);
    if (
      keys.some((key) => !['id', 'name', 'insert', 'disabled', 'config', 'isolate'].includes(key))
    )
      throw new Error(`legacy composition patch field ${keys.join(',')} is not convertible`);
    if (patch.insert !== undefined) {
      if (keys.some((key) => key !== 'insert'))
        throw new Error(
          'legacy insert patch must be root-only; not convertible to native semantics'
        );
      for (const entry of patch.insert) track(entry);
      nativePatches.push({
        insert: cloneLoaderConfig([...patch.insert]) as NonNullable<PatchOptions['insert']>
      });
      continue;
    }
    // Legacy semantics: an id-targeted patch that matches nothing is an error.
    if (patch.id !== undefined && !ids.has(patch.id))
      throw new Error(`legacy composition patch targets unknown entry ${patch.id}`);
    const next: PatchOptions = {};
    if (patch.id !== undefined) next.id = patch.id;
    if (patch.name !== undefined) next.name = patch.name;
    if ('config' in patch) next.config = cloneLoaderConfig(patch.config);
    if (patch.isolate !== undefined) next.isolate = cloneLoaderConfig(patch.isolate);
    if (patch.disabled !== undefined) next.disabled = patch.disabled ?? false;
    nativePatches.push(next);
  }
  return {
    origin: { kind: 'legacy', label },
    expressionsApproved: false,
    patches: nativePatches
  };
}

/** sha256 over raw asset bytes (C02.8). */
export function digestAsset(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Deterministic canonical serialization for parse identity. Expression nodes
 * are `{ __jsExpr }` plain objects, so they serialize as data here — the
 * original expression text becomes part of the identity without ever being
 * evaluated.
 */
function digestCanonical(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const body = keys
    .map(
      (key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`
    )
    .join(',');
  return `{${body}}`;
}

/**
 * Resolved configuration revision facts persisted beside installations
 * (C02.9): desired (saved), validated (checked), and effective (running)
 * revisions are distinct; a volatile candidate that never took effect stays
 * visible as a desired≠effective difference.
 */
export interface ConfigurationRevisionRecord {
  readonly revisionId: string;
  readonly assetDigest: string;
  readonly layerIdentities: ProfileIdentity['layers'];
  readonly compilerVersion: string;
}

export function configurationRevision(
  identity: ProfileIdentity,
  assetDigest: string
): ConfigurationRevisionRecord {
  return {
    revisionId: digestCanonical({ identity: identity.digest, assetDigest }),
    assetDigest,
    layerIdentities: identity.layers,
    compilerVersion: identity.compilerVersion
  };
}
