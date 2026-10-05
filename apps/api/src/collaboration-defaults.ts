import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { collaborationDefaultsSchema } from '@keeco/contracts';
import {
  unsetCollaborationDefaults,
  type CollaborationDefaultsStore
} from './collaboration-defaults-store.js';

function unauthorized(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return reply.code(401).send({
    error: { code: 'E100002', message: 'Authentication required', requestId: request.id }
  });
}

export function registerCollaborationDefaultsRoutes(
  app: FastifyInstance,
  store: CollaborationDefaultsStore
): void {
  const read = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    return reply.send(
      (await store.read({ tenantId: principal.user.tenantId, userId: principal.user.id })) ??
        unsetCollaborationDefaults()
    );
  };
  const update = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = request.sessionPrincipal;
    if (!principal) return unauthorized(reply, request);
    const parsed = collaborationDefaultsSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: 'collaboration_defaults_invalid',
          message: 'Collaboration defaults payload is invalid.',
          requestId: request.id
        }
      });
    return reply.send(
      await store.write(
        { tenantId: principal.user.tenantId, userId: principal.user.id },
        parsed.data
      )
    );
  };
  app.get('/api/v1/collaboration-defaults', read);
  app.post('/api/v1/collaboration-defaults/update', update);
  app.get('/api/self/v1/collaboration-defaults', read);
  app.post('/api/self/v1/collaboration-defaults/update', update);
}
