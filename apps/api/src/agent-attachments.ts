import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  DocumentError,
  validId,
  type DocumentActor,
  type DocumentAttachments
} from '@keeco/document';

/**
 * Human attachment download for the existing frontend contract
 * `GET /api/self/v1/agent-attachments/download?attachmentId=`.
 *
 * Office render (and export) publish onto the Document Host attachment
 * plane (P13 artifacts under owner-scoped caller-named ids). This route
 * reads that plane; it does not invent a second blob store. Upload, parse
 * and text-window remain unregistered — those are still the P14 batch-4
 * orchestration surface, not a success stand-in.
 */

export interface AgentAttachmentRouteOptions {
  attachments: DocumentAttachments | null;
}

const ERROR_STATUS: Record<string, number> = {
  document_invalid: 400,
  document_not_found: 404
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply
    .code(status)
    .header('cache-control', 'no-store')
    .send({
      error: { code, message, requestId: request.id }
    });
}

function actorOf(request: FastifyRequest): DocumentActor | null {
  const principal = request.sessionPrincipal;
  if (!principal || principal.user.tenantId === '' || principal.user.id === '') return null;
  return { tenantId: principal.user.tenantId, userId: principal.user.id };
}

export function registerAgentAttachmentRoutes(
  app: FastifyInstance,
  options: AgentAttachmentRouteOptions
): void {
  const { attachments } = options;

  app.get('/api/self/v1/agent-attachments/download', async (request, reply) => {
    const actor = actorOf(request);
    if (actor === null) {
      return fail(reply, request, 401, 'unauthorized', 'unauthorized');
    }
    if (attachments === null) {
      return fail(
        reply,
        request,
        503,
        'agent_attachment_unavailable',
        'Agent attachment download requires the Document attachment plane.'
      );
    }
    const attachmentId = String((request.query as { attachmentId?: unknown }).attachmentId ?? '');
    if (!validId(attachmentId)) {
      return fail(reply, request, 400, 'invalid_request', 'attachmentId is required');
    }
    try {
      const file = await attachments.read(actor, attachmentId);
      return reply
        .header('cache-control', 'no-store')
        .header('content-type', file.mediaType)
        .header('content-length', String(file.content.length))
        .send(file.content);
    } catch (error) {
      if (error instanceof DocumentError) {
        return fail(
          reply,
          request,
          ERROR_STATUS[error.code] ?? 500,
          error.code === 'document_not_found' ? 'not_found' : error.code,
          error.message
        );
      }
      if (
        typeof error === 'object' &&
        error !== null &&
        (error as { name?: string }).name === 'DocumentError' &&
        typeof (error as { code?: unknown }).code === 'string'
      ) {
        const code = (error as { code: string }).code;
        return fail(
          reply,
          request,
          ERROR_STATUS[code] ?? 500,
          code === 'document_not_found' ? 'not_found' : code,
          error instanceof Error ? error.message : 'attachment read failed'
        );
      }
      throw error;
    }
  });
}
