import type { PluginInstallationRecord, PluginPackageRecord } from './types.js';

export interface StandardActor {
  tenantId: string;
  subjectId: string;
  subjectKind: 'user' | 'service';
}
export type StandardAction =
  | 'import'
  | 'install'
  | 'enable'
  | 'disable'
  | 'upgrade'
  | 'revoke'
  | 'invoke'
  | 'read'
  | 'recover';
export interface StandardAuthorizationTarget {
  packageId?: string;
  packageKey?: string;
  installationId?: string;
  componentId?: string;
  scopeKind?: 'tenant' | 'workspace' | 'user';
  scopeId?: string | null;
  targetPackageId?: string;
}
/** Explicit compatibility boundary for callers known to represent a trusted user. */
export function trustedStandardUser(tenantId: string, subjectId: string): StandardActor {
  return { tenantId, subjectId, subjectKind: 'user' };
}
export interface StandardAuthority {
  /** Current trusted actor membership/grants, never claims from a package/request body. */
  authorize(
    actor: StandardActor,
    action: StandardAction,
    target: StandardAuthorizationTarget
  ): Promise<boolean>;
}
export interface StandardAssetRecord {
  path: string;
  artifactId: string;
  digest: string;
  sizeBytes: number;
}
export interface StandardComponent {
  id: string;
  kind: 'agent-skill' | 'mcp-server' | 'trusted-service' | 'session-command';
  name: string;
  assetPaths: string[];
  descriptor: Record<string, unknown>;
}
export interface StandardRevision {
  packageId: string;
  tenantId: string;
  packageKey: string;
  digest: string;
  sequence: number;
  originalVersion: string | null;
  originalManifest: Record<string, unknown>;
  directories: string[];
  components: StandardComponent[];
  assets: StandardAssetRecord[];
  createdAt: string;
}
/** Only immutable copied bytes from the imports boundary, never a filesystem path to reopen. */
export interface StandardPackageSupply {
  packageKey: string;
  digest: string;
  originalVersion: string | null;
  originalManifest: Record<string, unknown>;
  components: StandardComponent[];
  files: { path: string; content: Uint8Array; digest: string; mediaType: string }[];
  directories: string[];
  diagnostics: unknown[];
}
export interface StandardArtifactPort {
  put(input: {
    tenantId: string;
    name: string;
    mediaType: string;
    content: AsyncIterable<Uint8Array>;
    createdBy: string;
    idempotencyKey: string;
    expectedDigest: string;
  }): Promise<{
    record: {
      id: string;
      tenantId: string;
      digest: string | null;
      sizeBytes: number;
      status: string;
    };
    replayed: boolean;
  }>;
  get(
    tenantId: string,
    id: string
  ): Promise<{
    id: string;
    tenantId: string;
    digest: string | null;
    sizeBytes: number;
    status: string;
  }>;
  remove(tenantId: string, id: string): Promise<unknown>;
}
export interface StandardResourceContext {
  actor: StandardActor;
  installationId: string;
  packageId: string;
  revisionDigest: string;
  controlVersion: number;
  acquisitionKey: string;
  component: StandardComponent;
  assets: StandardAssetRecord[];
}
export interface StandardResourceOwner {
  /** Safe, bounded failure category. Never return remote messages, credentials or process output. */
  failureReason?(cause: unknown): StandardResourceFailureReason | null;
  /** Must be idempotent by acquisitionKey, enforce the supplied fence, and never run untrusted code in the API. */
  acquire(
    context: StandardResourceContext
  ): Promise<{ resourceId: string; acquisitionKey: string }>;
  /** Close admission and report pending sealed work before any component of the installation is released. */
  prepareRelease?(context: StandardResourceContext): Promise<void>;
  /** Owner confirms actual release AND fences late acquisitions for this key; repeat-safe, rejects if unconfirmed. */
  release(context: StandardResourceContext): Promise<void>;
}
export interface StandardImportJob {
  id: string;
  tenantId: string;
  idempotencyKey: string;
  digest: string;
  packageKey: string;
  expectedHeadDigest: string | null;
  status: 'uploading' | 'failed' | 'completed';
  assets: StandardAssetRecord[];
  packageId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface StandardAcquisition {
  key: string;
  componentId: string;
  packageId: string;
  controlVersion: number;
  resourceId: string | null;
  released: boolean;
}
export interface StandardControl {
  installationId: string;
  tenantId: string;
  phase: 'idle' | 'activating' | 'releasing' | 'activation_failed' | 'release_failed';
  operationId: string | null;
  operation: 'enable' | 'disable' | 'upgrade' | 'revoke' | null;
  targetPackageId: string | null;
  acquisitions: StandardAcquisition[];
  reason: string | null;
}
export interface StandardAudit {
  id: string;
  tenantId: string;
  actorId: string;
  actorKind: StandardActor['subjectKind'];
  action: string;
  installationId: string | null;
  packageId: string | null;
  at: string;
  detail: Record<string, unknown>;
}
export type StandardMutableInstallation = {
  -readonly [K in keyof PluginInstallationRecord]: PluginInstallationRecord[K];
};
export interface StandardState {
  packages: PluginPackageRecord[];
  installations: StandardMutableInstallation[];
  revisions: StandardRevision[];
  imports: StandardImportJob[];
  controls: StandardControl[];
  audits: StandardAudit[];
}
export interface StandardPluginStore {
  readonly standardDurability: 'memory' | 'postgres' | 'sqlite';
  /** Synchronous mutation under one tenant-scoped durable transaction. No resource IO in this callback. */
  transactStandard<T>(tenantId: string, mutate: (state: StandardState) => T): Promise<T>;
  /** Bounded scan of durable activation/release transitions left by any process. */
  pendingStandardTransitions(
    limit: number,
    after?: { tenantId: string; installationId: string }
  ): Promise<{ tenantId: string; installationId: string }[]>;
  /** Serialize owner IO for one installation across API processes. */
  withStandardTransitionLock<T>(
    tenantId: string,
    installationId: string,
    run: () => Promise<T>
  ): Promise<T>;
}
export type StandardResourceFailureReason =
  | 'connection_approval_required'
  | 'connection_approval_changed'
  | 'connection_failed'
  | 'protocol_incompatible'
  | 'credentials_unavailable'
  | 'host_unavailable'
  | 'permission_denied'
  | 'package_changed'
  | 'cleanup_unconfirmed'
  | 'operation_canceled'
  | 'component_failed';

export class StandardPluginError extends Error {
  constructor(
    readonly code:
      | 'unauthorized'
      | 'invalid_package'
      | 'not_found'
      | 'conflict'
      | 'cas_conflict'
      | 'asset_unavailable'
      | 'owner_unavailable'
      | 'activation_failed'
      | 'release_failed'
      | 'operation_pending',
    message: string,
    readonly reason: StandardResourceFailureReason | undefined = undefined
  ) {
    super(message);
    this.name = 'StandardPluginError';
  }
}

/** The owner still serves sealed work; the installation remains in its release transition. */
export class StandardResourceDrainPending extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StandardResourceDrainPending';
  }
}
export function emptyStandardState(): StandardState {
  return { packages: [], installations: [], revisions: [], imports: [], controls: [], audits: [] };
}
