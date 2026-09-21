import type { Asset, AssetMetadata, AssetSlot, Profile } from './types.js';

/**
 * Consumer-owned ports for the Branding service (P21a), ported from the
 * legacy `branding/service/ports.go`. All mutation ports are optional at
 * construction, but a missing dependency is never treated as success: manage
 * paths answer unavailable instead of silently saving.
 */

export interface BrandingActor {
  tenantId: string;
  userId: string;
  ipAddress: string;
  userAgent: string;
}

export interface UpdateProfileCommand {
  companyName: string;
  companyShortName: string;
  productName: string;
  productShortName: string;
  loginCardSubtitle: string;
  loginStoryLines: string[];
  adminTitle: string;
  appTitle: string;
  defaultLocale: string;
  themeColor: string;
  copyrightText: string;
  supportEmail: string;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  icpNumber: string;
}

export interface UploadAssetCommand {
  slot: AssetSlot;
  /** Content-Type header the client declared; magic bytes stay authoritative. */
  declaredContentType: string;
  content: Uint8Array;
}

export interface BrandingAuditEntry {
  tenantId: string;
  actorUserId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  ipAddress: string;
  userAgent: string;
  payload: Record<string, unknown>;
  at: Date;
}

/**
 * Opaque transaction handle. Mutations pass it down so profile/asset writes
 * and the audit record commit together (or not at all).
 */
export interface BrandingTx {
  /** Brand tag so callers cannot accidentally pass another subsystem's handle. */
  readonly brandingTx: 'branding-tx';
}

export interface BrandingStore {
  getProfile(hostId: string, tx?: BrandingTx): Promise<Profile>;
  /** Updates the stored row (revision + 1); a host without a row is not found. */
  updateProfile(
    hostId: string,
    command: UpdateProfileCommand,
    actorId: string,
    tx?: BrandingTx
  ): Promise<Profile>;
  getAsset(hostId: string, slot: AssetSlot, tx?: BrandingTx): Promise<Asset>;
  putAsset(hostId: string, asset: Asset, actorId: string, tx?: BrandingTx): Promise<AssetMetadata>;
  deleteAsset(hostId: string, slot: AssetSlot, tx?: BrandingTx): Promise<void>;
}

/**
 * Narrow login-host resolution port. The login-host authority belongs to the
 * identity domain (legacy 0091 platform_login_hosts); this package only
 * CONSUMES it: map a request hostname to its host id, with the default host
 * selected for empty/unknown hostnames per the legacy protocol. Implementations
 * throw on infrastructure failure — an unreachable authority is an error,
 * never an implicit success. This package ships no login-host authority of
 * its own.
 */
export interface BrandingHostResolver {
  resolveHost(hostname: string): Promise<{ hostId: string }>;
}

/** Persistent audit port. Records join the domain transaction. */
export interface BrandingAuditWriter {
  record(entry: BrandingAuditEntry, tx?: BrandingTx): Promise<void>;
}

export interface BrandingTransactor {
  within<T>(work: (tx: BrandingTx) => Promise<T>): Promise<T>;
}

export type BrandingPermissionDecision = 'allow' | 'deny';

export interface BrandingPermissionQuery {
  tenantId: string;
  userId: string;
  permission: string;
}

/**
 * Authoritative permission port. The legacy manage surface requires
 * `tenant.manage`; the grant itself is owned by the identity authority and
 * injected here. Implementations throw on dependency failure — a broken
 * permission check must reject, and this port never defaults to allow.
 */
export interface BrandingPermissionPort {
  authorize(query: BrandingPermissionQuery): Promise<BrandingPermissionDecision>;
}

/** Legacy permission string for the branding manage console. */
export const BRANDING_MANAGE_PERMISSION = 'tenant.manage';
