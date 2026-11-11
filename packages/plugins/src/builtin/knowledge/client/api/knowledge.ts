import { apiCommand, apiRemove, apiRequest, apiUpdate } from '@keeco/shared/api/client';
import { ApiError } from '@keeco/shared/api/errors';
import {
  type KnowledgeScope,
  type KnowledgeSelectionGrant,
  type KnowledgeBase,
  type CreateKnowledgeBaseRequest,
  type UpdateKnowledgeBaseRequest,
  type KnowledgeDocument,
  type KnowledgeChunk,
  type RetrieveKnowledgeRequest,
  type KnowledgeRetrievalResult,
  type KnowledgeWorkflowUsage,
  type KnowledgeApi
} from '@keeco/shared/api/types/knowledge';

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
export type {
  KnowledgeBaseKind,
  KnowledgeVisibility,
  KnowledgeBaseStatus,
  KnowledgeDocumentStatus,
  KnowledgeScope,
  KnowledgeSelectionGrant,
  KnowledgeBase,
  CreateKnowledgeBaseRequest,
  UpdateKnowledgeBaseRequest,
  KnowledgeDocument,
  KnowledgeChunk,
  RetrieveKnowledgeRequest,
  KnowledgeRetrievalResult,
  KnowledgeWorkflowUsage,
  KnowledgeApi
} from '@keeco/shared/api/types/knowledge';
