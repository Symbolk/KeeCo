import type {
  PluginDesiredState,
  PluginInstallationRecord,
  PluginObservedState,
  PluginPackageRecord
} from './types.js';

/** Fields a lifecycle transition may move — always with control_version CAS. */
export interface InstallationPatch {
  readonly desiredState?: PluginDesiredState;
  readonly observedState?: PluginObservedState;
  readonly activatedAt?: string | null;
  readonly revokedAt?: string | null;
  readonly revokeReason?: string | null;
  readonly lastError?: string | null;
  readonly updatedAt: string;
}

/**
 * Persistence port. `updateInstallation` is compare-and-swap on
 * control_version: it returns false (and writes nothing) when the stored
 * version differs — concurrent lifecycle operations never interleave.
 * `findByIdempotencyKey` backs replay: the first write wins.
 */
export interface PluginPlatformStore {
  insertPackage(record: PluginPackageRecord): Promise<void>;
  findPackage(tenantId: string, id: string): Promise<PluginPackageRecord | undefined>;
  /** Exact (namespace, key, version) lookup — the dependency resolution read. */
  findPackageVersion(
    tenantId: string,
    sourceNamespace: string,
    packageKey: string,
    version: string
  ): Promise<PluginPackageRecord | undefined>;
  listPackages(tenantId: string): Promise<PluginPackageRecord[]>;

  insertInstallation(record: PluginInstallationRecord): Promise<void>;
  findInstallation(tenantId: string, id: string): Promise<PluginInstallationRecord | undefined>;
  findInstallationByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string
  ): Promise<PluginInstallationRecord | undefined>;
  /** CAS: applies only when stored control_version === expectedControlVersion. */
  updateInstallation(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    patch: InstallationPatch
  ): Promise<boolean>;
  listInstallations(tenantId: string): Promise<PluginInstallationRecord[]>;
}
