import { createHash } from 'node:crypto';
import { composeProfile, type CompositionPatch } from './compose.js';
import type { CompositionEntry } from './profile.js';
import { createCompositionRevision } from './preset.js';

function canonical(value: unknown, ancestors = new Set<object>()): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object') throw new Error('Composition profile requires JSON-like values');
  if (ancestors.has(value)) throw new Error('Composition profile cannot contain cycles');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype)
    throw new Error('Composition profile requires plain objects');
  ancestors.add(value);
  const output = Array.isArray(value)
    ? value.map((child) => canonical(child, ancestors))
    : Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, child]) => [key, canonical(child, ancestors)])
      );
  ancestors.delete(value);
  return output;
}

/** A bundle is versioned configuration, never a source of executable imports. */
export interface CompositionBundle {
  readonly id: string;
  readonly version: string;
  readonly entries: readonly CompositionEntry[];
  /** Exact versions accepted by this bundle's tested host. */
  readonly peers: Readonly<Record<string, string>>;
}

export interface ResolvedProfile {
  readonly id: string;
  readonly entries: readonly CompositionEntry[];
  readonly bundles: readonly {
    id: string;
    version: string;
    peers: Readonly<Record<string, string>>;
  }[];
  readonly host: Readonly<Record<string, string>>;
}

/** Exact executable bytes for every enabled module in a published profile. */
export interface CompositionArtifactPin {
  readonly name: string;
  readonly version: string;
  readonly digest: string;
  readonly tenantId: string;
  /** Immutable ArtifactService record containing the executable package bytes. */
  readonly artifactId: string;
}

export interface LockedProfile extends ResolvedProfile {
  /** Distinct from the configuration-only profile ID. */
  readonly publicationId: string;
  readonly artifacts: readonly CompositionArtifactPin[];
}

const digestPattern = /^sha256:[0-9a-f]{64}$/;

/**
 * Seal executable identity into a profile. A config-only hash must never be
 * used as a rollback target: every enabled module needs exact retained bytes.
 * Availability and trust are checked by the publishing application before it
 * changes the durable admission pointer.
 */
export function lockProfile(
  profile: ResolvedProfile,
  artifacts: readonly CompositionArtifactPin[]
): LockedProfile {
  const required = new Set(
    profile.entries.filter((entry) => !entry.disabled).map((entry) => entry.name)
  );
  const byName = new Map<string, CompositionArtifactPin>();
  for (const pin of artifacts) {
    if (!required.has(pin.name))
      throw new Error(`Artifact ${pin.name} is not enabled in this profile`);
    if (byName.has(pin.name)) throw new Error(`Duplicate artifact pin ${pin.name}`);
    if (
      !pin.tenantId.trim() ||
      !pin.artifactId.trim() ||
      !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(pin.version)
    )
      throw new Error(`Artifact ${pin.name} requires an ID and exact version`);
    if (!digestPattern.test(pin.digest)) throw new Error(`Artifact ${pin.name} has invalid digest`);
    byName.set(pin.name, Object.freeze({ ...pin }));
  }
  for (const name of required) {
    if (!byName.has(name)) throw new Error(`Enabled module ${name} has no artifact pin`);
  }
  const ordered = Object.freeze([...byName.values()].sort((a, b) => a.name.localeCompare(b.name)));
  const configuration = {
    id: profile.id,
    entries: profile.entries,
    bundles: profile.bundles,
    host: profile.host
  };
  const publicationId = `sha256:${createHash('sha256')
    .update(JSON.stringify(canonical({ configuration, artifacts: ordered })))
    .digest('hex')}`;
  return Object.freeze({ ...profile, publicationId, artifacts: ordered });
}

/**
 * Resolve the same ordered bundle graph at every process entry. A peer mismatch
 * fails before any Cordis Fiber is created. The hash identifies configuration;
 * code retention still requires an artifact store and is not implied by it.
 */
export function resolveProfile(
  bundles: readonly CompositionBundle[],
  host: Readonly<Record<string, string>>,
  patches: readonly CompositionPatch[] = []
): ResolvedProfile {
  const selected = new Set<string>();
  for (const bundle of bundles) {
    if (!bundle.id.trim() || !bundle.version.trim())
      throw new Error('Composition bundle requires an id and version');
    if (selected.has(bundle.id)) throw new Error(`Duplicate composition bundle ${bundle.id}`);
    selected.add(bundle.id);
    for (const [name, expected] of Object.entries(bundle.peers)) {
      if (host[name] !== expected)
        throw new Error(
          `Composition bundle ${bundle.id}@${bundle.version} requires ${name}@${expected}; host has ${host[name] ?? '(missing)'}`
        );
    }
  }
  const entries = composeProfile(
    bundles.flatMap((bundle) => bundle.entries),
    patches
  );
  const lockedBundles = bundles.map(({ id, version, peers }) => ({
    id,
    version,
    peers: Object.fromEntries(Object.entries(peers).sort(([a], [b]) => a.localeCompare(b)))
  }));
  const lockedHost = Object.fromEntries(
    Object.entries(host).sort(([a], [b]) => a.localeCompare(b))
  );
  const digest = createHash('sha256')
    .update(JSON.stringify(canonical({ bundles: lockedBundles, host: lockedHost, entries })))
    .digest('hex');
  const id = `sha256:${digest}`;
  const revision = createCompositionRevision(id, entries);
  return Object.freeze({
    id,
    entries: revision.entries,
    bundles: Object.freeze(
      lockedBundles.map((bundle) =>
        Object.freeze({ ...bundle, peers: Object.freeze(bundle.peers) })
      )
    ),
    host: Object.freeze(lockedHost)
  });
}
