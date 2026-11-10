import type { AppStoreItem, AppStoreItemInput, AppStoreOwner } from '@keeco/contracts';
import type { AppStorePublicationBinding } from './admission.js';
import type { ExternalScanResult, ScanFile } from './external-scan-policy.js';

export const EXTERNAL_SCAN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const EXTERNAL_SCAN_LEASE_MS = 180_000;
export const EXTERNAL_SCAN_RENEW_MS = 30_000;
export const EXTERNAL_SOURCE_IDENTITY = 'external-upload-v1';
export interface ExternalPublicationActor {
  owner: AppStoreOwner;
  uploader: Exclude<AppStoreOwner, { kind: 'enterprise' }>;
  /** Original authenticated domain scope. Neither field implies AppStore ownership. */
  scope: { tenantId: string; userId: string };
}
export interface ExternalComponentInput {
  entryPath: string;
  name: string;
  summary: string;
  publisherName: string;
  label: string;
}
export interface ExternalPublicationInput {
  idempotencyKey?: string;
  sourceId?: string;
  visibility?: 'owner' | 'public';
  files: readonly ScanFile[];
  components: readonly ExternalComponentInput[];
}
export interface ExternalComponentIntent {
  entryPath: string;
  sourceKey: string;
  item: AppStoreItemInput;
  label: string;
  publicationHead: AppStoreItem['head'];
  predecessor: string | null;
}
export interface ExternalFileReference {
  path: string;
  size: number;
  digest: string;
  uploadKey: string;
}
export interface ExternalIntakeDefinition extends ExternalPublicationActor {
  schemaVersion: 1;
  id: string;
  sourceId: string;
  artifactPartitionId: string;
  inputDigest: string;
  idempotencyKey: string;
  inventoryDigest: string;
  sourceEvidenceDigest: string;
  createdAt: string;
  files: ExternalFileReference[];
  components: ExternalComponentIntent[];
  visibility: 'owner' | 'public';
  signature: 'absent';
}
export type ExternalPublicationStage =
  | 'awaiting-upload'
  | 'awaiting-authorization'
  | 'queued'
  | 'scanning'
  | 'publishing'
  | 'published'
  | 'partial'
  | 'blocked'
  | 'cancelled';
export interface ExternalComponentState {
  entryPath: string;
  itemId: string | null;
  versionId: string | null;
  status: 'pending' | 'published' | 'blocked';
  failure: string | null;
  receipt: { admissionId: string; headRevision: number } | null;
}
export interface ExternalJobState {
  authorizationId: string | null;
  status: ExternalPublicationStage;
  mode: 'publish' | 'rescan';
  generation: number;
  attemptId: string | null;
  leaseUntil: number | null;
  failure: string | null;
  components: ExternalComponentState[];
}
export interface ExternalPublicationJob {
  definition: ExternalIntakeDefinition;
  state: ExternalJobState;
  revokedAt: string | null;
}
export interface ExternalScanAttempt {
  id: string;
  jobId: string;
  generation: number;
  startedAt: string;
  bindings: { entryPath: string; binding: AppStorePublicationBinding }[];
}
export interface ExternalScanReceipt {
  attemptId: string;
  jobId: string;
  result: ExternalScanResult;
  bindings: ExternalScanAttempt['bindings'];
  /** Authenticated byte intake is separate from the scanner's finite coverage. */
  sourceVerification: 'received-from-authenticated-uploader';
}
export interface ExternalPublicationStatus {
  id: string;
  idempotencyKey: string;
  sourceId: string;
  owner: AppStoreOwner;
  visibility: 'owner' | 'public';
  status: ExternalPublicationStage;
  /** Historical admitted components, independent of workflow cancellation/failure and eligibility. */
  publicationStatus: 'none' | 'partial' | 'published';
  mode: 'publish' | 'rescan';
  revokedAt: string | null;
  failure: string | null;
  retainedFiles: number;
  totalFiles: number;
  components: ExternalComponentState[];
  provenance: {
    source: 'external-upload-v1';
    signature: 'absent';
    verified: 'received-from-authenticated-uploader';
  };
  scan: ExternalScanResult | null;
}
