import { apiCommand, apiRemove, apiRequest, apiUpdate } from './client';
import { ApiError } from './errors';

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

export function knowledgeSelectionGrant(
  ids: readonly string[]
): KnowledgeSelectionGrant | undefined {
  const knowledgeBaseIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort();
  if (!knowledgeBaseIds.length) return undefined;
  if (knowledgeBaseIds.length > 8 || knowledgeBaseIds.some((id) => id.length > 128)) {
    throw new Error('一次最多选择 8 个知识库');
  }
  return { contract: 'harness.knowledge.v1', knowledgeBaseIds };
}

export function knowledgeBaseCanRetrieve(base: KnowledgeBase): boolean {
  return (
    base.enabled && base.status === 'ready' && Boolean(base.engineType && base.engineDatasetId)
  );
}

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

function isKnowledgeBase(value: unknown): value is KnowledgeBase {
  if (!value || typeof value !== 'object') return false;
  const base = value as Partial<KnowledgeBase>;
  return (
    typeof base.id === 'string' &&
    typeof base.name === 'string' &&
    typeof base.kind === 'string' &&
    typeof base.visibility === 'string' &&
    typeof base.itemCount === 'number' &&
    typeof base.enabled === 'boolean'
  );
}

function readKnowledgeBaseList(payload: unknown): KnowledgeBase[] {
  const data = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data?: unknown }).data
      : undefined;
  if (!Array.isArray(data) || !data.every(isKnowledgeBase)) {
    throw new ApiError(502, '知识库列表响应格式无效，请刷新后重试', payload);
  }
  return data;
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

function knowledgeApiFor(scope: KnowledgeScope): KnowledgeApi {
  const root = scope === 'self' ? '/api/self/v1/knowledge' : '/api/v1/knowledge';
  return {
    list: async () => readKnowledgeBaseList(await apiCommand<unknown>(`${root}/query`, undefined)),
    get: (id: string) => apiCommand<KnowledgeBase>(`${root}/get`, undefined, { query: { id } }),
    create: (body: CreateKnowledgeBaseRequest) => apiCommand<KnowledgeBase>(root, body),
    update: (id: string, body: UpdateKnowledgeBaseRequest) =>
      apiUpdate<KnowledgeBase>(`${root}/update`, body, { query: { id } }),
    remove: (id: string) => apiRemove<void>(`${root}/delete`, { query: { id } }),

    listDocuments: async (knowledgeBaseId: string) => {
      const payload = await apiCommand<{ data?: KnowledgeDocument[] }>(
        `${root}/documents/query`,
        undefined,
        { query: { knowledgeBaseId } }
      );
      return payload.data ?? [];
    },
    getDocument: (id: string) =>
      apiCommand<KnowledgeDocument>(`${root}/documents/get`, undefined, { query: { id } }),
    uploadDocument: (knowledgeBaseId: string, file: File, name?: string) => {
      const form = new FormData();
      form.set('knowledgeBaseId', knowledgeBaseId);
      form.set('name', name ?? file.name);
      form.set('file', file, file.name);
      return apiRequest<KnowledgeDocument>(`${root}/documents`, {
        method: 'POST',
        rawBody: form
      });
    },
    refreshDocument: (id: string) =>
      apiCommand<KnowledgeDocument>(`${root}/documents/refresh`, undefined, { query: { id } }),
    deleteDocument: (id: string) => apiRemove<void>(`${root}/documents/delete`, { query: { id } }),

    listChunks: async (knowledgeBaseId: string, documentId: string) => {
      const payload = await apiCommand<{ data?: KnowledgeChunk[] }>(
        `${root}/chunks/query`,
        undefined,
        {
          query: { knowledgeBaseId, documentId }
        }
      );
      return payload.data ?? [];
    },
    addChunk: (knowledgeBaseId: string, documentId: string, content: string) =>
      apiCommand<KnowledgeChunk>(
        `${root}/chunks`,
        { content },
        { query: { knowledgeBaseId, documentId } }
      ),
    updateChunk: (knowledgeBaseId: string, documentId: string, chunkId: string, content: string) =>
      apiUpdate<KnowledgeChunk>(
        `${root}/chunks/update`,
        { content },
        { query: { knowledgeBaseId, documentId, chunkId } }
      ),
    deleteChunk: (knowledgeBaseId: string, documentId: string, chunkId: string) =>
      apiRemove<void>(`${root}/chunks/delete`, { query: { knowledgeBaseId, documentId, chunkId } }),

    retrieve: async (knowledgeBaseId: string, body: RetrieveKnowledgeRequest) => {
      const payload = await apiCommand<{ data?: KnowledgeRetrievalResult[] }>(
        `${root}/retrieval/query`,
        { query: body.query, topK: body.topK, filter: body.filter },
        { query: { knowledgeBaseId } }
      );
      return payload.data ?? [];
    },
    listWorkflowUsage: async (knowledgeBaseId: string) => {
      const payload = await apiCommand<{ data?: KnowledgeWorkflowUsage[] }>(
        `${root}/workflow-usage`,
        undefined,
        { query: { knowledgeBaseId } }
      );
      return payload.data ?? [];
    }
  };
}

export const selfKnowledgeApi = knowledgeApiFor('self');
export const tenantKnowledgeApi = knowledgeApiFor('tenant');

export function knowledgeApi(scope: KnowledgeScope): KnowledgeApi {
  return scope === 'self' ? selfKnowledgeApi : tenantKnowledgeApi;
}
