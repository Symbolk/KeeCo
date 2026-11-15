import type {
  AppStoreSourceInput,
  AppStoreSourceRecord,
  AppStoreSourceReservation
} from './sources.js';
import type { AppStoreAdmissionDecision } from './admission.js';
import type {
  AppStoreItem,
  AppStoreItemInput,
  AppStoreKind,
  AppStoreOwner,
  AppStoreVersion,
  AppStoreVersionInput
} from '@keeco/contracts';

export interface AppStoreSourceVersion {
  source: AppStoreSourceRecord;
  item: AppStoreItem | null;
  version: AppStoreVersion | null;
}

/** Persistence port. Publication admission and principal authorization belong to
 * the trusted application service, before it calls these management commands. */
export interface AppStoreCatalog {
  /** Host-only lookup for already-authorized plan nodes, including retained withdrawn versions. */
  getSourceOwner(itemId: string): Promise<AppStoreOwner | null>;
  /** Exact owner-scoped producer intent lookup; never scans foreign/private history. */
  findSource(
    owner: AppStoreOwner,
    identity: string,
    key: string,
    revision: string
  ): Promise<{ item: AppStoreItem; source: AppStoreSourceRecord | null } | null>;
  reserveSource(
    owner: AppStoreOwner,
    input: AppStoreSourceInput
  ): Promise<AppStoreSourceReservation>;
  getSource(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreSourceRecord | null>;
  /** One current database snapshot of exact producer ownership and the same
   * item/version visibility as separate reads. This does not grant execution. */
  getSourceVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreSourceVersion | null>;
  hasNativeProvenance(owner: AppStoreOwner, itemId: string): Promise<boolean>;
  publishAdmitted(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number,
    decision: AppStoreAdmissionDecision,
    rejectNative?: boolean
  ): Promise<AppStoreItem>;
  getAdmission(
    owner: AppStoreOwner,
    itemId: string,
    revision: number
  ): Promise<AppStoreAdmissionDecision | null>;
  createItem(owner: AppStoreOwner, input: AppStoreItemInput): Promise<AppStoreItem>;
  getItem(owner: AppStoreOwner, itemId: string): Promise<AppStoreItem | null>;
  installedResource(
    owner: AppStoreOwner,
    installationId: string
  ): Promise<{ item: AppStoreItem; version: AppStoreVersion } | null>;
  listItems(owner: AppStoreOwner, kind?: AppStoreKind): Promise<AppStoreItem[]>;
  listVersions(owner: AppStoreOwner, itemId: string): Promise<AppStoreVersion[]>;
  appendVersion(
    owner: AppStoreOwner,
    itemId: string,
    input: AppStoreVersionInput,
    rejectNative?: boolean
  ): Promise<AppStoreVersion>;
  getVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreVersion | null>;
  /** Visibility-scoped publication fact, separate from immutable version content. */
  isVersionPublished(owner: AppStoreOwner, itemId: string, versionId: string): Promise<boolean>;
  publish(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number
  ): Promise<AppStoreItem>;
  withdraw(
    owner: AppStoreOwner,
    itemId: string,
    expectedRevision: number,
    rejectNative?: boolean
  ): Promise<AppStoreItem>;
  revokeVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number,
    rejectNative?: boolean
  ): Promise<AppStoreItem>;
}

export class AppStoreError extends Error {
  constructor(
    readonly code:
      | 'app_store_product_managed'
      | 'app_store_source_drift'
      | 'app_store_invalid'
      | 'app_store_installation_ambiguous'
      | 'app_store_selection_unsupported'
      | 'app_store_unauthenticated'
      | 'app_store_forbidden'
      | 'app_store_unavailable'
      | 'app_store_admission_denied'
      | 'app_store_not_found'
      | 'app_store_version_conflict'
      | 'app_store_revision_conflict'
      | 'app_store_version_revoked'
      | 'app_store_plan_expired'
      | 'app_store_unpublished'
      | 'app_store_host_unsupported'
      | 'app_store_host_unavailable'
      | 'app_store_target_required'
      | 'app_store_target_conflict'
      | 'app_store_receipt_invalid'
      | 'app_store_cleanup_required'
      | 'app_store_dependency_invalid'
      | 'app_store_configuration_invalid'
      | 'app_store_external_identity_mismatch'
      | 'app_store_idempotency_conflict'
      | 'app_store_operation_pending'
      | 'app_store_operation_stale'
      | 'app_store_system_essential',
    message: string = code
  ) {
    super(message);
    this.name = 'AppStoreError';
  }
}
