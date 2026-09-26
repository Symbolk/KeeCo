import { z } from 'zod';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  CollaborationWorkError,
  CollaborationWorkProtocol,
  type CollaborationWorkService
} from '@keeco/collaboration';
import {
  collaborationProtocolDescriptor,
  type CollaborationProtocolErrorCode
} from '@keeco/contracts';

export const collaborationProtocolHttpStatus: Record<CollaborationProtocolErrorCode, number> = {
  authentication_required: 401,
  protocol_invalid: 400,
  protocol_version_unsupported: 409,
  protocol_capability_unsupported: 409,
  work_invalid: 400,
  work_forbidden: 403,
  work_not_found: 404,
  work_conflict: 409,
  work_dependency_pending: 409,
  work_evidence_invalid: 409,
  work_unavailable: 503
};

const id = z.string().trim().min(1).max(160);
const path = z.object({ collaborationId: id, workId: id.optional() });
const page = z.strictObject({
  afterId: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});

/** Authenticated actor is server-derived even when the surrounding app is trusted-local. */
export function registerCollaborationWorkRoutes(
  app: FastifyInstance,
  service: CollaborationWorkService,
  workspaceId: string
): void {
  const protocol = new CollaborationWorkProtocol(service, (cause) => {
    app.log.error({ err: cause }, 'Collaboration protocol request failed');
  });
  app.get('/api/v1/collaboration-protocol', async (request, reply) => {
    if (!request.sessionPrincipal) {
      const result = await protocol.handle(null, null);
      return reply.code(401).send(result);
    }
    return reply.header('cache-control', 'no-store').send(collaborationProtocolDescriptor());
  });
  app.post('/api/v1/collaboration-protocol', async (request, reply) => {
    const principal = request.sessionPrincipal;
    const result = await protocol.handle(
      principal
        ? {
            tenantId: principal.user.tenantId,
            workspaceId,
            userId: principal.user.id
          }
        : null,
      request.body
    );
    return reply
      .header('cache-control', 'no-store')
      .code(result.ok ? 200 : collaborationProtocolHttpStatus[result.error.code])
      .send(result);
  });
  const error = (reply: FastifyReply, status: number, code: string) =>
    reply.code(status).send({ error: { code, message: code, requestId: reply.request.id } });
  const handle =
    (operation: 'create' | 'command' | 'list' | 'accept') =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const principal = request.sessionPrincipal;
      if (!principal) return error(reply, 401, 'authentication_required');
      const parsed = path.safeParse(request.params);
      if (!parsed.success) return error(reply, 400, 'work_invalid');
      const actor = { tenantId: principal.user.tenantId, workspaceId, userId: principal.user.id };
      const { collaborationId, workId } = parsed.data;
      try {
        if (operation === 'accept') {
          if (!z.strictObject({}).safeParse(request.body ?? {}).success)
            return error(reply, 400, 'work_invalid');
          const participant = await service.acceptParticipation(actor, collaborationId);
          return reply.send({ participantId: participant.id, status: participant.status });
        }
        if (operation === 'list') {
          const query = page.safeParse(request.query);
          if (!query.success) return error(reply, 400, 'work_invalid');
          const items = await service.list(
            actor,
            collaborationId,
            query.data.afterId ?? null,
            query.data.limit
          );
          return reply.send({
            items,
            nextCursor: items.length === query.data.limit ? items.at(-1)!.id : null
          });
        }
        const result =
          operation === 'create'
            ? await service.create(actor, collaborationId, request.body)
            : await service.command(actor, collaborationId, workId!, request.body);
        return reply.code(operation === 'create' && !result.duplicate ? 201 : 200).send(result);
      } catch (cause) {
        if (!(cause instanceof CollaborationWorkError)) {
          request.log.error({ err: cause }, 'Collaboration work request failed');
          return error(reply, 503, 'work_unavailable');
        }
        return error(
          reply,
          {
            work_invalid: 400,
            work_forbidden: 403,
            work_not_found: 404,
            work_conflict: 409,
            work_dependency_pending: 409,
            work_evidence_invalid: 409,
            work_unavailable: 503
          }[cause.code],
          cause.code
        );
      }
    };
  app.post('/api/v1/collaborations/:collaborationId/participation/accept', handle('accept'));
  app.post('/api/v1/collaborations/:collaborationId/work-items', handle('create'));
  app.get('/api/v1/collaborations/:collaborationId/work-items', handle('list'));
  app.post(
    '/api/v1/collaborations/:collaborationId/work-items/:workId/commands',
    handle('command')
  );
}
