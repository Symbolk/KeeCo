import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  documentCollaborationStateSchema,
  sessionDocumentAnnotationSchema,
  sessionDocumentSelectionSchema,
  type DocumentCollaborationState
} from '@keeco/contracts';
import { DocumentError, type DocumentActor, type DocumentStore } from '@keeco/document';

const paramsSchema = z.strictObject({ documentId: z.string().min(1).max(128) });
const writeSchema = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  state: documentCollaborationStateSchema
});
const empty: DocumentCollaborationState = { annotations: [], submitted: [] };

export class DocumentCollaborationConflict extends Error {}

export class PgDocumentCollaboration {
  constructor(
    private readonly pool: Pick<Pool, 'query'>,
    private readonly documents: Pick<DocumentStore, 'readDocument'>
  ) {}

  async read(actor: DocumentActor, documentId: string) {
    await this.documents.readDocument(actor, documentId, 0);
    const result = await this.pool.query<{ revision: string; state: unknown }>(
      `SELECT revision, state FROM document_collaboration_states
       WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3`,
      [actor.tenantId, actor.userId, documentId]
    );
    const row = result.rows[0];
    return row
      ? { revision: Number(row.revision), state: documentCollaborationStateSchema.parse(row.state) }
      : { revision: 0, state: empty };
  }

  async prepareAnnotation(actor: DocumentActor, documentId: string, raw: unknown) {
    const input = z
      .strictObject({
        selection: sessionDocumentSelectionSchema,
        selections: z.array(sessionDocumentSelectionSchema).min(2).max(16).optional(),
        text: z.string().trim().min(1).max(1000)
      })
      .parse(raw);
    const document = await this.documents.readDocument(actor, documentId, 0);
    if (input.selection.documentId !== documentId)
      throw new z.ZodError([
        { code: 'custom', path: ['selection'], message: '批注必须属于当前文档' }
      ]);
    if (
      input.selection.version !== document.version ||
      input.selection.digest !== document.digest ||
      input.selection.format !== document.format
    )
      throw new DocumentCollaborationConflict('文档已更新，请重新选择批注范围。');
    const now = new Date().toISOString();
    return sessionDocumentAnnotationSchema.parse({
      ...input,
      id: newEntityId(),
      status: 'open',
      createdAt: now,
      updatedAt: now
    });
  }

  async write(actor: DocumentActor, documentId: string, raw: unknown) {
    const { expectedRevision, state } = writeSchema.parse(raw);
    await this.documents.readDocument(actor, documentId, 0);
    const annotationIds = new Set(state.annotations.map((annotation) => annotation.id));
    if (
      annotationIds.size !== state.annotations.length ||
      new Set(state.submitted.map((snapshot) => snapshot.id)).size !== state.submitted.length ||
      [...state.annotations, ...state.submitted].some(
        (entry) => entry.selection.documentId !== documentId
      )
    )
      throw new z.ZodError([
        { code: 'custom', path: ['state'], message: '批注必须属于当前文档且不能重复' }
      ]);
    const result = await this.pool.query<{ revision: string }>(
      expectedRevision === 0
        ? `INSERT INTO document_collaboration_states (tenant_id, owner_user_id, document_id, revision, state)
           SELECT $1,$2,$3,1,$5::jsonb WHERE $4::bigint=0 ON CONFLICT DO NOTHING RETURNING revision`
        : `UPDATE document_collaboration_states SET revision=revision+1, state=$5::jsonb, updated_at=now()
           WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 AND revision=$4 RETURNING revision`,
      [actor.tenantId, actor.userId, documentId, expectedRevision, JSON.stringify(state)]
    );
    if (!result.rows[0]) throw new DocumentCollaborationConflict();
    return { revision: Number(result.rows[0].revision) };
  }
}

export function registerDocumentCollaborationRoutes(
  app: FastifyInstance,
  options: {
    store: PgDocumentCollaboration | null;
    resolveActor: (request: FastifyRequest) => DocumentActor;
  }
) {
  app.register(async (routes) => {
    routes.addHook('onRequest', async (request, reply) => {
      if (!request.sessionPrincipal)
        return reply.code(401).send({
          error: { code: 'authentication_required', message: '需要登录。', requestId: request.id }
        });
    });
    routes.setErrorHandler((error: unknown, request, reply) => {
      const status =
        error instanceof DocumentCollaborationConflict
          ? 409
          : error instanceof z.ZodError
            ? 400
            : error instanceof DocumentError && error.code === 'document_not_found'
              ? 404
              : 503;
      if (status === 503) request.log.error({ err: error }, 'document collaboration unavailable');
      return reply.code(status).send({
        error: {
          code: 'document_collaboration_failed',
          message:
            status === 409
              ? (error as Error).message || '批注已在其他窗口更新，请重新加载后重试。'
              : status === 404
                ? '文档不存在或不可访问。'
                : status === 400
                  ? '文档批注参数无效。'
                  : '文档修改记录暂时无法保存，请重试。'
        }
      });
    });
    const scope = (request: FastifyRequest) => {
      if (!options.store) throw new Error('document collaboration unavailable');
      return {
        store: options.store,
        actor: {
          tenantId: request.sessionPrincipal!.user.tenantId,
          userId: request.sessionPrincipal!.user.id
        },
        documentId: paramsSchema.parse(request.params).documentId
      };
    };
    routes.get('/api/v1/documents/:documentId/collaboration', async (request) => {
      const { store, actor, documentId } = scope(request);
      return store.read(actor, documentId);
    });
    routes.post(
      '/api/v1/documents/:documentId/collaboration/annotation-drafts',
      async (request) => {
        const { store, actor, documentId } = scope(request);
        return store.prepareAnnotation(actor, documentId, request.body);
      }
    );
    routes.patch('/api/v1/documents/:documentId/collaboration', async (request) => {
      const { store, actor, documentId } = scope(request);
      return store.write(actor, documentId, request.body);
    });
  });
}
