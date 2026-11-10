import type { AppStoreOwner } from '@keeco/contracts';
import type { ModelRecord, ProviderRecord, RouteRecord } from './types.js';

export const MODEL_DESCRIPTOR_PRODUCER = 'keeco.model-descriptor-authoring';
export type ModelSourceKind = 'provider' | 'model' | 'route';
export type ModelSourceRow = ProviderRecord | ModelRecord | RouteRecord;
/** Supplied by authenticated roots, never parsed from catalog input. */
export interface ModelSourceAuthor {
  owner: AppStoreOwner;
  author: { kind: 'account' | 'local-owner'; id: string };
  scope: { tenantId: string; userId: string };
}
export interface ModelSourceChange {
  kind: ModelSourceKind;
  before: ModelSourceRow | null;
  after: ModelSourceRow | null;
}
export interface ModelSourceEvidence {
  id: string;
  schemaVersion: 1;
  producer: typeof MODEL_DESCRIPTOR_PRODUCER;
  kind: ModelSourceKind;
  tenantId: string;
  resourceId: string;
  modelCatalogId: string | null;
  owner: AppStoreOwner;
  creator: ModelSourceAuthor['author'];
  author: ModelSourceAuthor['author'];
  scope: ModelSourceAuthor['scope'];
  predecessorId: string | null;
  deleted: boolean;
  semantic: Record<string, unknown>;
  digest: string;
}
export interface ModelDescriptorSelection {
  model: ModelRecord;
  routes: RouteRecord[];
  providers: ProviderRecord[];
  evidence: ModelSourceEvidence[];
}
export interface ModelDescriptorRevision {
  id: string;
  tenantId: string;
  modelId: string;
  owner: AppStoreOwner;
  creator: ModelSourceAuthor['author'];
  author: ModelSourceAuthor['author'];
  closure: {
    model: Record<string, unknown>;
    routes: Record<string, unknown>[];
    providers: Record<string, unknown>[];
    evidence: ModelSourceEvidence[];
  };
  publicDescriptor: ModelPublicDescriptor;
  digest: string;
}
export interface ModelPublicDescriptor {
  schemaVersion: 1;
  name: string;
  description: string;
  modelTypes: readonly string[];
  modelFeatures: readonly string[];
  contextLength: number | null;
  maxOutputTokens: number | null;
  protocols: {
    protocol: string;
    declaration: Record<string, unknown> | null;
    gatewayOperations: string[];
    gatewayRole: string;
  }[];
  configuration: 'consumer-binding-required';
  upstreamVerification: 'not-verified';
  inferenceVerification: 'not-performed';
  pricingVerification: 'declared-unverified';
}
export interface ModelCatalogSourceStore {
  commitAuthoredDescriptorChange(
    author: ModelSourceAuthor,
    changes: readonly ModelSourceChange[]
  ): Promise<void>;
  getSourceEvidence(
    tenantId: string,
    kind: ModelSourceKind,
    id: string
  ): Promise<ModelSourceEvidence | null>;
  listRouteSourceEvidence(tenantId: string, modelId: string): Promise<ModelSourceEvidence[]>;
  saveDescriptor(
    revision: ModelDescriptorRevision,
    selection: ModelDescriptorSelection
  ): Promise<void>;
  getDescriptor(tenantId: string, id: string): Promise<ModelDescriptorRevision | null>;
}
