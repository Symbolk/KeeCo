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
 * version differs. Cross-installation dependency transitions use the
 * reservation methods below; per-row CAS alone is insufficient for those.
 * `findByIdempotencyKey` backs replay: the first write wins.
 */
export interface PluginPlatformStore {
  insertPackage(record: PluginPackageRecord): Promise<void>;
  findPackage(tenantId: string, id: string): Promise<PluginPackageRecord | undefined>;
  /**
   * R07: seal the installed content identity (tree digest) on a package —
   * written when content lands in the harness package store.
   */
  sealContentDigest(tenantId: string, packageId: string, contentDigest: string): Promise<void>;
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
  /** Atomically verify pinned dependencies and reserve activation. */
  reserveEnable(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    updatedAt: string
  ): Promise<boolean>;
  /** Atomically verify no live dependent and reserve resource release. */
  reserveRelease(
    tenantId: string,
    id: string,
    expectedControlVersion: number,
    updatedAt: string,
    desiredState?: 'disabled' | 'uninstalled',
    revokeReason?: string | null
  ): Promise<boolean>;
  listInstallations(tenantId: string): Promise<PluginInstallationRecord[]>;
}
