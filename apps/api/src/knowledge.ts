import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  KnowledgeError,
  type KnowledgeActor,
  type KnowledgeBase,
  type KnowledgeDocument,
  type KnowledgeService
} from '@keeco/knowledge';

/**
 * Knowledge REST surface (P16 batch 4), ported from the legacy Go
 * `knowledge/transport/http/handler.go`. Both roots expose the full endpoint
 * set; they differ only in list scope (legacy ListTenant/ListSelf):
 * - `POST /api/v1/knowledge/query`      — shared bases (scope tenant)
 * - `POST /api/self/v1/knowledge/query` — the caller's own bases (scope self)
 * Documents and chunks live in the retrieval engine; the platform proxies
 * editor operations over these endpoints. The legacy requirePerm
 * resource-operation port is not published yet (P01); the actor's permission
 * set comes from the interim catalog-admin mapping in app.ts.
 */

export interface KnowledgeRouteOptions {
  /** null = degraded: every endpoint answers 503 knowledge_unavailable. */
  service: KnowledgeService | null;
  resolveActor: (request: FastifyRequest) => KnowledgeActor | Promise<KnowledgeActor>;
}

/** Legacy maximumRequestBodyBytes. */
const MAX_REQUEST_BYTES = 64 << 10;
/** Legacy maximumUploadBytes: deliberately below the gateway body cap so
 * uploads traverse without exceeding it. */
const MAX_UPLOAD_BYTES = 30 << 20;

/** Legacy writeProblem status mapping. */
const ERROR_STATUS: Record<string, number> = {
  tenant_context_required: 401,
  knowledge_owner_required: 401,
  knowledge_forbidden: 403,
  resource_not_found: 404,
  knowledge_document_not_found: 404,
  resource_conflict: 409,
  invalid_limit: 400,
  upload_file_required: 400,
  upload_name_required: 400,
  upload_type_unsupported: 400,
  upload_read_failed: 400,
  upload_too_large: 413,
  knowledge_name_required: 400,
  knowledge_visibility_invalid: 400,
  knowledge_engine_config_immutable: 400,
  knowledge_engine_config_invalid: 400,
  knowledge_document_name_required: 400,
  knowledge_query_required: 400,
  chunk_content_required: 400,
  chunk_content_too_large: 400,
  chunk_id_required: 400,
  knowledge_unavailable: 503,
  knowledge_engine_unavailable: 503,
  knowledge_disabled: 503,
  knowledge_index_unavailable: 503,
  knowledge_retrieval_failed: 503,
  knowledge_source_identity_missing: 503,
  knowledge_result_invalid: 503
};

class TransportError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof KnowledgeError || error instanceof TransportError) {
    return fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
  }
  return fail(reply, request, 503, 'knowledge_unavailable', 'Knowledge service is unavailable.');
}

/** Legacy strconv.Atoi: an unparsable limit is a 400, not a silent default. */
function parseLimit(raw: string | undefined): number {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return 0;
  if (!/^[+-]?\d+$/.test(trimmed)) {
    throw new TransportError('invalid_limit', 'Limit must be an integer.');
  }
  return Number.parseInt(trimmed, 10);
}

/** Legacy allowedMIMEType: document formats a retrieval engine can
 * meaningfully parse; lowercase, parameters stripped. */
const ALLOWED_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/html',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/json'
]);

function allowedMIMEType(mime: string): boolean {
  return ALLOWED_MIME_TYPES.has(mime.split(';', 2)[0]!.trim().toLowerCase());
}

/** Legacy baseResponse wire shape (ownerUserId omitempty). */
function toBaseWire(base: KnowledgeBase) {
  return {
    id: base.id,
    tenantId: base.tenantId,
    ...(base.ownerUserId !== '' ? { ownerUserId: base.ownerUserId } : {}),
    name: base.name,
    description: base.description,
    kind: base.kind,
    config: base.config,
    visibility: base.visibility,
    engineType: base.engineType,
    engineDatasetId: base.engineDatasetId,
    engineConfig: base.engineConfig,
    status: base.status,
    itemCount: base.itemCount,
    enabled: base.enabled,
    createdAt: base.createdAt.toISOString(),
    updatedAt: base.updatedAt.toISOString()
  };
}

/** Legacy documentResponse wire shape (error omitempty). */
function toDocumentWire(document: KnowledgeDocument) {
  return {
    id: document.id,
    tenantId: document.tenantId,
    knowledgeBaseId: document.knowledgeBaseId,
    name: document.name,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    checksum: document.checksum,
    uploaderUserId: document.uploaderUserId,
    status: document.status,
    parseProgress: document.parseProgress,
    engineDocumentId: document.engineDocumentId,
    ...(document.error !== '' ? { error: document.error } : {}),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

export function registerKnowledgeRoutes(
  app: FastifyInstance,
  options: KnowledgeRouteOptions
): void {
  const { service, resolveActor } = options;

  // Multipart uploads parse to a raw buffer; the handler runs the buffer
  // through the platform Response/FormData parser (Node built-in undici).
  app.addContentTypeParser(
    'multipart/form-data',
    { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES },
    (_request, body, done) => done(null, body)
  );

  const actorOf = async (request: FastifyRequest): Promise<KnowledgeActor> => {
    const actor = await resolveActor(request);
    if (actor.tenantId.trim() === '') {
      throw new TransportError('tenant_context_required', 'Tenant context is required.');
    }
    return actor;
  };

  const requireService = (): KnowledgeService => {
    if (service === null) {
      throw new TransportError('knowledge_unavailable', 'Knowledge service is unavailable.');
    }
    return service;
  };

  const onQuery = (surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const limit = parseLimit((request.query as { limit?: string }).limit);
        const items = await requireService().list(actor, surface, limit);
        return reply.send({ data: items.map(toBaseWire) });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onGet =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        return reply.send(toBaseWire(await requireService().get(actor, id)));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onCreate =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const body = (request.body ?? {}) as {
          name?: string;
          description?: string;
          kind?: string;
          visibility?: string;
          config?: Record<string, unknown>;
          engineConfig?: Record<string, unknown>;
        };
        const base = await requireService().create(actor, {
          name: typeof body.name === 'string' ? body.name : '',
          description: typeof body.description === 'string' ? body.description : '',
          kind: typeof body.kind === 'string' ? body.kind : '',
          visibility: typeof body.visibility === 'string' ? body.visibility : '',
          ownerUserId: '',
          config: body.config ?? {},
          engineConfig: body.engineConfig ?? {}
        });
        return reply.code(201).send(toBaseWire(base));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onUpdate =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        const body = (request.body ?? {}) as {
          name?: string;
          description?: string;
          kind?: string;
          config?: Record<string, unknown>;
          engineConfig?: Record<string, unknown>;
          enabled?: boolean;
        };
        const base = await requireService().update(actor, id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.kind !== undefined ? { kind: body.kind } : {}),
          ...(body.config !== undefined ? { config: body.config } : {}),
          ...(body.engineConfig !== undefined ? { engineConfig: body.engineConfig } : {}),
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {})
        });
        return reply.send(toBaseWire(base));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onRemove =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        await requireService().delete(actor, id);
        return reply.code(204).send();
      } catch (error) {
        return sendError(error, request, reply);
      }
    };
  // ---- documents ----

  const onDocumentsQuery =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const query = request.query as { knowledgeBaseId?: string; limit?: string };
        const limit = parseLimit(query.limit);
        const items = await requireService().listDocuments(
          actor,
          query.knowledgeBaseId ?? '',
          limit
        );
        return reply.send({ data: items.map(toDocumentWire) });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onDocumentsGet =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        return reply.send(toDocumentWire(await requireService().getDocument(actor, id)));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onDocumentsCreate =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const raw = request.body;
        if (!Buffer.isBuffer(raw)) {
          throw new TransportError('upload_file_required', 'A file is required.');
        }
        const contentType = String(request.headers['content-type'] ?? '');
        let form: FormData;
        try {
          form = await new Response(new Uint8Array(raw), {
            headers: { 'content-type': contentType }
          }).formData();
        } catch {
          throw new TransportError('upload_too_large', 'Upload exceeds the maximum size.');
        }
        const knowledgeBaseId = String(form.get('knowledgeBaseId') ?? '').trim();
        let name = String(form.get('name') ?? '').trim();
        const file = form.get('file');
        if (!(file instanceof File)) {
          throw new TransportError('upload_file_required', 'A file is required.');
        }
        if (name === '') name = file.name;
        if (name === '') {
          throw new TransportError('upload_name_required', 'A document name is required.');
        }
        if (!allowedMIMEType(file.type)) {
          throw new TransportError('upload_type_unsupported', 'The file type is not supported.');
        }
        const data = Buffer.from(await file.arrayBuffer());
        const document = await requireService().createDocument(actor, knowledgeBaseId, {
          knowledgeBaseId,
          name,
          mimeType: file.type,
          sizeBytes: data.length,
          // Legacy transport never computed a checksum; the column keeps the
          // legacy empty value until the pipeline starts filling it.
          checksum: '',
          uploaderUserId: actor.userId,
          data
        });
        return reply.code(201).send(toDocumentWire(document));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onDocumentsRefresh =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        return reply.send(toDocumentWire(await requireService().syncDocumentProgress(actor, id)));
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onDocumentsDelete =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const id = (request.query as { id?: string }).id ?? '';
        await requireService().deleteDocument(actor, id);
        return reply.code(204).send();
      } catch (error) {
        return sendError(error, request, reply);
      }
    };
  // ---- chunks ----

  const onChunksQuery =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const query = request.query as {
          knowledgeBaseId?: string;
          documentId?: string;
          limit?: string;
        };
        const limit = parseLimit(query.limit);
        const chunks = await requireService().listChunks(
          actor,
          query.knowledgeBaseId ?? '',
          query.documentId ?? '',
          limit
        );
        return reply.send({
          data: chunks.map((chunk) => ({ id: chunk.id, content: chunk.content }))
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onChunksCreate =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const query = request.query as { knowledgeBaseId?: string; documentId?: string };
        const body = (request.body ?? {}) as { content?: string };
        const chunk = await requireService().addChunk(
          actor,
          query.knowledgeBaseId ?? '',
          query.documentId ?? '',
          { content: typeof body.content === 'string' ? body.content : '' }
        );
        return reply.code(201).send({ id: chunk.id, content: chunk.content });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onChunksUpdate =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const query = request.query as {
          knowledgeBaseId?: string;
          documentId?: string;
          chunkId?: string;
        };
        const body = (request.body ?? {}) as { content?: string };
        const chunk = await requireService().updateChunk(
          actor,
          query.knowledgeBaseId ?? '',
          query.documentId ?? '',
          query.chunkId ?? '',
          { content: typeof body.content === 'string' ? body.content : '' }
        );
        return reply.send({ id: chunk.id, content: chunk.content });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onChunksDelete =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const query = request.query as {
          knowledgeBaseId?: string;
          documentId?: string;
          chunkId?: string;
        };
        await requireService().deleteChunk(
          actor,
          query.knowledgeBaseId ?? '',
          query.documentId ?? '',
          query.chunkId ?? ''
        );
        return reply.code(204).send();
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  // ---- retrieval & usage ----

  const onRetrievalQuery =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const knowledgeBaseId =
          (request.query as { knowledgeBaseId?: string }).knowledgeBaseId ?? '';
        const body = (request.body ?? {}) as {
          query?: string;
          topK?: number;
          filter?: Record<string, unknown>;
        };
        const results = await requireService().retrieve(actor, knowledgeBaseId, {
          query: typeof body.query === 'string' ? body.query : '',
          topK: typeof body.topK === 'number' ? body.topK : 0,
          filter: body.filter ?? {}
        });
        return reply.send({
          data: results.map((result) => ({
            text: result.text,
            score: result.score,
            sourceRef: result.sourceRef,
            metadata: result.metadata
          }))
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  const onWorkflowUsage =
    (_surface: 'tenant' | 'self') => async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const actor = await actorOf(request);
        const knowledgeBaseId =
          (request.query as { knowledgeBaseId?: string }).knowledgeBaseId ?? '';
        const usages = await requireService().listWorkflowUsage(actor, knowledgeBaseId);
        return reply.send({
          data: usages.map((usage) => ({
            workflowId: usage.workflowId,
            name: usage.name,
            version: usage.version,
            source: usage.source
          }))
        });
      } catch (error) {
        return sendError(error, request, reply);
      }
    };

  app.post('/api/v1/knowledge/query', onQuery('tenant'));
  app.post('/api/self/v1/knowledge/query', onQuery('self'));
  app.post('/api/v1/knowledge/get', onGet('tenant'));
  app.post('/api/self/v1/knowledge/get', onGet('self'));
  app.post('/api/v1/knowledge', { bodyLimit: MAX_REQUEST_BYTES }, onCreate('tenant'));
  app.post('/api/self/v1/knowledge', { bodyLimit: MAX_REQUEST_BYTES }, onCreate('self'));
  app.post('/api/v1/knowledge/update', { bodyLimit: MAX_REQUEST_BYTES }, onUpdate('tenant'));
  app.post('/api/self/v1/knowledge/update', { bodyLimit: MAX_REQUEST_BYTES }, onUpdate('self'));
  app.post('/api/v1/knowledge/delete', onRemove('tenant'));
  app.post('/api/self/v1/knowledge/delete', onRemove('self'));
  app.post('/api/v1/knowledge/documents/query', onDocumentsQuery('tenant'));
  app.post('/api/self/v1/knowledge/documents/query', onDocumentsQuery('self'));
  app.post('/api/v1/knowledge/documents/get', onDocumentsGet('tenant'));
  app.post('/api/self/v1/knowledge/documents/get', onDocumentsGet('self'));
  app.post('/api/v1/knowledge/documents', onDocumentsCreate('tenant'));
  app.post('/api/self/v1/knowledge/documents', onDocumentsCreate('self'));
  app.post('/api/v1/knowledge/documents/refresh', onDocumentsRefresh('tenant'));
  app.post('/api/self/v1/knowledge/documents/refresh', onDocumentsRefresh('self'));
  app.post('/api/v1/knowledge/documents/delete', onDocumentsDelete('tenant'));
  app.post('/api/self/v1/knowledge/documents/delete', onDocumentsDelete('self'));
  app.post('/api/v1/knowledge/chunks/query', onChunksQuery('tenant'));
  app.post('/api/self/v1/knowledge/chunks/query', onChunksQuery('self'));
  app.post('/api/v1/knowledge/chunks', { bodyLimit: MAX_REQUEST_BYTES }, onChunksCreate('tenant'));
  app.post(
    '/api/self/v1/knowledge/chunks',
    { bodyLimit: MAX_REQUEST_BYTES },
    onChunksCreate('self')
  );
  app.post(
    '/api/v1/knowledge/chunks/update',
    { bodyLimit: MAX_REQUEST_BYTES },
    onChunksUpdate('tenant')
  );
  app.post(
    '/api/self/v1/knowledge/chunks/update',
    { bodyLimit: MAX_REQUEST_BYTES },
    onChunksUpdate('self')
  );
  app.post('/api/v1/knowledge/chunks/delete', onChunksDelete('tenant'));
  app.post('/api/self/v1/knowledge/chunks/delete', onChunksDelete('self'));
  app.post(
    '/api/v1/knowledge/retrieval/query',
    { bodyLimit: MAX_REQUEST_BYTES },
    onRetrievalQuery('tenant')
  );
  app.post(
    '/api/self/v1/knowledge/retrieval/query',
    { bodyLimit: MAX_REQUEST_BYTES },
    onRetrievalQuery('self')
  );
  app.post('/api/v1/knowledge/workflow-usage', onWorkflowUsage('tenant'));
  app.post('/api/self/v1/knowledge/workflow-usage', onWorkflowUsage('self'));
}
