/**
 * Knowledge base API across the two HTTP surfaces: `self` manages the
 * member's own private bases (/api/self/v1), `tenant` manages the shared
 * enterprise bases (/api/v1, writes gated by workspace.content.manage).
 * Documents and chunks live in the retrieval engine (RAGFlow or the local
 * fake engine); the platform proxies editor operations over these endpoints.
 */

export type KnowledgeBaseKind = 'vector' | 'fulltext';

export type KnowledgeVisibility = 'tenant' | 'private';

export type KnowledgeBaseStatus = 'ready' | 'provisioning' | 'failed' | 'disabled';

export type KnowledgeDocumentStatus =
  'uploading' | 'uploaded' | 'parsing' | 'indexed' | 'failed' | 'deleted';

export type KnowledgeScope = 'self' | 'tenant';

/** Read restriction carried by the existing durable run grants envelope. */
export type KnowledgeSelectionGrant = {
  contract: 'harness.knowledge.v1';
  knowledgeBaseIds: string[];
};

export interface KnowledgeBase {
  id: string;
  tenantId: string;
  ownerUserId?: string;
  name: string;
  description: string;
  kind: KnowledgeBaseKind;
  config: Record<string, unknown> | null;
  visibility: KnowledgeVisibility;
  engineType: string;
  engineDatasetId: string;
  engineConfig: Record<string, unknown> | null;
  status: KnowledgeBaseStatus;
  itemCount: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateKnowledgeBaseRequest {
  name: string;
  description: string;
  kind: KnowledgeBaseKind;
  visibility?: KnowledgeVisibility;
  config?: Record<string, unknown>;
  engineConfig?: Record<string, unknown>;
}

export interface UpdateKnowledgeBaseRequest {
  name?: string;
  description?: string;
  kind?: KnowledgeBaseKind;
  config?: Record<string, unknown>;
  engineConfig?: Record<string, unknown>;
  enabled?: boolean;
}

export interface KnowledgeDocument {
  id: string;
  tenantId: string;
  knowledgeBaseId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  uploaderUserId: string;
  status: KnowledgeDocumentStatus;
  parseProgress: number;
  engineDocumentId: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeChunk {
  id: string;
  content: string;
}

export interface RetrieveKnowledgeRequest {
  query: string;
  topK?: number;
  filter?: Record<string, unknown>;
}

export interface KnowledgeRetrievalResult {
  text: string;
  score: number;
  sourceRef: string;
  metadata?: Record<string, unknown>;
}

export interface KnowledgeWorkflowUsage {
  workflowId: string;
  name: string;
  version: number;
  source: 'input' | 'binding';
}

export interface KnowledgeApi {
  list: () => Promise<KnowledgeBase[]>;
  get: (id: string) => Promise<KnowledgeBase>;
  create: (body: CreateKnowledgeBaseRequest) => Promise<KnowledgeBase>;
  update: (id: string, body: UpdateKnowledgeBaseRequest) => Promise<KnowledgeBase>;
  remove: (id: string) => Promise<void>;
  listDocuments: (knowledgeBaseId: string) => Promise<KnowledgeDocument[]>;
  getDocument: (id: string) => Promise<KnowledgeDocument>;
  uploadDocument: (
    knowledgeBaseId: string,
    file: File,
    name?: string
  ) => Promise<KnowledgeDocument>;
  refreshDocument: (id: string) => Promise<KnowledgeDocument>;
  deleteDocument: (id: string) => Promise<void>;
  listChunks: (knowledgeBaseId: string, documentId: string) => Promise<KnowledgeChunk[]>;
  addChunk: (
    knowledgeBaseId: string,
    documentId: string,
    content: string
  ) => Promise<KnowledgeChunk>;
  updateChunk: (
    knowledgeBaseId: string,
    documentId: string,
    chunkId: string,
    content: string
  ) => Promise<KnowledgeChunk>;
  deleteChunk: (knowledgeBaseId: string, documentId: string, chunkId: string) => Promise<void>;
  retrieve: (
    knowledgeBaseId: string,
    body: RetrieveKnowledgeRequest
  ) => Promise<KnowledgeRetrievalResult[]>;
  listWorkflowUsage: (knowledgeBaseId: string) => Promise<KnowledgeWorkflowUsage[]>;
}
