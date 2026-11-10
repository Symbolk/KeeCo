/**
 * Knowledge domain (P16 batch 3), ported from the legacy Go
 * `knowledge/domain`: tenant- or user-owned retrieval corpora (Base) and their
 * platform-owned document ingestion state machine (Document). Engine ids are
 * recorded but never authoritative — the platform database is the system of
 * record and the retrieval engine is a disposable index backend.
 */

export type KnowledgeErrorCode =
  | 'tenant_context_required'
  | 'knowledge_unavailable'
  | 'knowledge_forbidden'
  | 'knowledge_name_required'
  | 'knowledge_owner_required'
  | 'knowledge_visibility_invalid'
  | 'knowledge_engine_config_immutable'
  | 'knowledge_engine_config_invalid'
  | 'knowledge_engine_unavailable'
  | 'knowledge_disabled'
  | 'knowledge_index_unavailable'
  | 'knowledge_query_required'
  | 'knowledge_retrieval_failed'
  | 'knowledge_source_identity_missing'
  | 'knowledge_result_invalid'
  | 'knowledge_document_name_required'
  | 'knowledge_document_not_found'
  | 'chunk_content_required'
  | 'chunk_content_too_large'
  | 'chunk_id_required'
  | 'resource_not_found'
  | 'resource_conflict';

export class KnowledgeError extends Error {
  constructor(
    readonly code: KnowledgeErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'KnowledgeError';
  }
}

/** Legacy domain kinds. */
export const KNOWLEDGE_KINDS = ['vector', 'fulltext'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

/** Legacy visibility scopes: private bases are owner-only, tenant bases are
 * shared and member-readable while only content managers may mutate them. */
export const KNOWLEDGE_VISIBILITIES = ['tenant', 'private'] as const;
export type KnowledgeVisibility = (typeof KNOWLEDGE_VISIBILITIES)[number];

/** Legacy base status (engine-binding lifecycle). */
export const KNOWLEDGE_BASE_STATUSES = ['ready', 'provisioning', 'failed', 'disabled'] as const;
export type KnowledgeBaseStatus = (typeof KNOWLEDGE_BASE_STATUSES)[number];

/** Legacy document status (platform-owned ingestion state machine). */
export const KNOWLEDGE_DOCUMENT_STATUSES = [
  'uploading',
  'uploaded',
  'parsing',
  'indexed',
  'failed',
  'deleted'
] as const;
export type KnowledgeDocumentStatus = (typeof KNOWLEDGE_DOCUMENT_STATUSES)[number];

/** Legacy domain.Base. */
export interface KnowledgeBase {
  readonly id: string;
  readonly tenantId: string;
  readonly ownerUserId: string;
  readonly name: string;
  readonly description: string;
  readonly kind: string;
  readonly config: Record<string, unknown>;
  readonly visibility: string;
  readonly engineType: string;
  readonly engineDatasetId: string;
  readonly engineConfig: Record<string, unknown>;
  readonly status: string;
  readonly itemCount: number;
  readonly enabled: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Legacy domain.Document. */
export interface KnowledgeDocument {
  readonly id: string;
  readonly tenantId: string;
  readonly knowledgeBaseId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksum: string;
  readonly uploaderUserId: string;
  readonly status: string;
  readonly parseProgress: number;
  readonly engineDocumentId: string;
  readonly error: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Legacy isTerminalDocumentStatus. */
export function isTerminalKnowledgeDocumentStatus(status: string): boolean {
  return status === 'indexed' || status === 'failed';
}
