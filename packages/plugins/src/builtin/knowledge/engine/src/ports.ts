/**
 * Knowledge ports (P16 batch 3), ported from the legacy Go
 * `knowledge/service/ports.go` and `engine.go`: consumer-owned persistence and
 * engine contracts. The engine adapter standardizes only what is
 * engine-agnostic; engine-specific tuning passes through opaque config maps.
 */
import type { KnowledgeBase, KnowledgeDocument } from './types.js';

/**
 * Legacy permContentManage authorization point. Until the P01
 * resource-operation port ships, the app layer maps this to the interim
 * catalog-admin role set (same convention as the other pre-P01 surfaces).
 */
export const KNOWLEDGE_PERM_CONTENT_MANAGE = 'workspace.content.manage';

/** Legacy service.Actor. */
export interface KnowledgeActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly permissions: readonly string[];
}

/** Legacy Actor.HasPermission (wildcard satisfies any check). */
export function knowledgeActorHasPermission(actor: KnowledgeActor, permission: string): boolean {
  return actor.permissions.some((granted) => granted === permission || granted === '*');
}

/** Legacy ListScope: tenant lists shared bases, self lists the caller's own. */
export type KnowledgeListScope = 'tenant' | 'self';

/** Legacy service.CreateCommand. */
export interface CreateKnowledgeBaseCommand {
  readonly name: string;
  readonly description: string;
  readonly kind: string;
  readonly visibility: string;
  readonly ownerUserId: string;
  readonly config: Record<string, unknown>;
  readonly engineConfig: Record<string, unknown>;
}

/** Legacy service.UpdateCommand: absent fields retain their stored values. */
export interface UpdateKnowledgeBaseCommand {
  readonly name?: string;
  readonly description?: string;
  readonly kind?: string;
  readonly config?: Record<string, unknown>;
  readonly engineConfig?: Record<string, unknown>;
  readonly enabled?: boolean;
}

/** Legacy service.CreateDocumentCommand. Data goes to the engine, never to
 * the platform database. */
export interface CreateKnowledgeDocumentCommand {
  readonly knowledgeBaseId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksum: string;
  readonly uploaderUserId: string;
  readonly data: Buffer;
}

/** Legacy service.UpdateDocumentProgressCommand; empty string fields keep the
 * stored value (legacy COALESCE on nil pointers). */
export interface UpdateKnowledgeDocumentProgressCommand {
  readonly status?: string;
  readonly parseProgress?: number;
  readonly engineDocumentId?: string;
  readonly error: string;
}

/** Legacy service.RetrievalQuery. */
export interface KnowledgeRetrievalQuery {
  readonly query: string;
  readonly topK: number;
  readonly filter: Record<string, unknown>;
}

/** Legacy service.RetrievalResult. engineDocumentId is the stable identity
 * used to exclude deleted sources. */
export interface KnowledgeRetrievalHit {
  readonly engineDocumentId: string;
  readonly text: string;
  readonly score: number;
  readonly sourceRef: string;
  readonly metadata: Record<string, unknown>;
}

/** Legacy service.PendingDocument (worker-facing sweep item). */
export interface PendingKnowledgeDocument {
  readonly document: KnowledgeDocument;
  readonly engineType: string;
  readonly engineDatasetId: string;
}

/** Legacy service.Chunk (engine-owned, never persisted by the platform). */
export interface KnowledgeChunk {
  readonly id: string;
  readonly content: string;
}

/** Legacy service.WorkflowUsage. */
export interface KnowledgeWorkflowUsage {
  readonly workflowId: string;
  readonly name: string;
  readonly version: number;
  readonly source: 'input' | 'binding';
}

/** Legacy service.Repository outbound persistence port. */
export interface KnowledgeRepository {
  list(
    tenantId: string,
    ownerUserId: string,
    scope: KnowledgeListScope,
    limit: number
  ): Promise<KnowledgeBase[]>;
  get(tenantId: string, id: string): Promise<KnowledgeBase>;
  create(tenantId: string, command: CreateKnowledgeBaseCommand): Promise<KnowledgeBase>;
  update(tenantId: string, id: string, command: UpdateKnowledgeBaseCommand): Promise<KnowledgeBase>;
  delete(tenantId: string, id: string): Promise<void>;
  bindEngineDataset(
    tenantId: string,
    id: string,
    engineType: string,
    engineDatasetId: string
  ): Promise<KnowledgeBase>;

  listDocuments(
    tenantId: string,
    knowledgeBaseId: string,
    limit: number
  ): Promise<KnowledgeDocument[]>;
  getDocument(tenantId: string, id: string): Promise<KnowledgeDocument>;
  createDocument(
    tenantId: string,
    command: CreateKnowledgeDocumentCommand
  ): Promise<KnowledgeDocument>;
  updateDocumentProgress(
    tenantId: string,
    id: string,
    command: UpdateKnowledgeDocumentProgressCommand
  ): Promise<KnowledgeDocument>;
  deleteDocument(tenantId: string, id: string): Promise<void>;
  completeDocumentDeletion(tenantId: string, id: string): Promise<void>;
  deletedEngineDocumentIds(
    tenantId: string,
    knowledgeBaseId: string,
    ids: readonly string[]
  ): Promise<ReadonlySet<string>>;
  incrementItemCount(tenantId: string, id: string, delta: number): Promise<void>;
  /** Worker-facing: pending ingestion across all tenants, bounded by limit. */
  listPendingDocuments(limit: number): Promise<PendingKnowledgeDocument[]>;
  listWorkflowUsage(tenantId: string, knowledgeBaseId: string): Promise<KnowledgeWorkflowUsage[]>;
}

/** Legacy service.DatasetSpec. */
export interface KnowledgeDatasetSpec {
  readonly name: string;
  readonly description: string;
  readonly engineConfig: Record<string, unknown>;
}

/** Legacy service.EngineDatasetRef. */
export interface KnowledgeEngineDatasetRef {
  readonly id: string;
}

/** Legacy service.DocumentContent. */
export interface KnowledgeDocumentContent {
  readonly name: string;
  readonly mimeType: string;
  readonly data: Buffer;
}

/** Legacy service.EngineDocumentRef. */
export interface KnowledgeEngineDocumentRef {
  readonly id: string;
}

/** Legacy service.EngineDocumentStatus. */
export interface KnowledgeEngineDocumentStatus {
  readonly status: string;
  readonly progress: number;
  readonly engineDocumentId: string;
  readonly error: string;
}

/** Legacy service.ChunkContent / ChunkRef / EngineChunk. */
export interface KnowledgeChunkContent {
  readonly content: string;
}
export interface KnowledgeChunkRef {
  readonly id: string;
}
export interface KnowledgeEngineChunk {
  readonly id: string;
  readonly content: string;
}

/** Legacy service.EngineAdapter outbound engine port. */
export interface KnowledgeEngineAdapter {
  readonly type: string;

  createDataset(spec: KnowledgeDatasetSpec): Promise<KnowledgeEngineDatasetRef>;
  updateDataset(ref: KnowledgeEngineDatasetRef, spec: KnowledgeDatasetSpec): Promise<void>;
  deleteDataset(ref: KnowledgeEngineDatasetRef): Promise<void>;

  uploadDocument(
    ref: KnowledgeEngineDatasetRef,
    content: KnowledgeDocumentContent
  ): Promise<KnowledgeEngineDocumentRef>;
  parseDocument(ref: KnowledgeEngineDatasetRef, doc: KnowledgeEngineDocumentRef): Promise<void>;
  replaceDocument(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef,
    content: KnowledgeDocumentContent
  ): Promise<void>;
  deleteDocument(ref: KnowledgeEngineDatasetRef, doc: KnowledgeEngineDocumentRef): Promise<void>;
  getDocumentStatus(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef
  ): Promise<KnowledgeEngineDocumentStatus>;

  listChunks(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef,
    limit: number
  ): Promise<KnowledgeEngineChunk[]>;
  addChunk(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef,
    content: KnowledgeChunkContent
  ): Promise<KnowledgeEngineChunk>;
  updateChunk(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef,
    chunk: KnowledgeChunkRef,
    content: KnowledgeChunkContent
  ): Promise<KnowledgeEngineChunk>;
  deleteChunk(
    ref: KnowledgeEngineDatasetRef,
    doc: KnowledgeEngineDocumentRef,
    chunk: KnowledgeChunkRef
  ): Promise<void>;

  retrieve(
    ref: KnowledgeEngineDatasetRef,
    query: KnowledgeRetrievalQuery
  ): Promise<KnowledgeRetrievalHit[]>;
}
