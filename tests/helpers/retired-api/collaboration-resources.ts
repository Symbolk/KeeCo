import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CollaborationResourceError,
  type CollaborationResourceProjection,
  type CollaborationResourceService
} from '../retired-execution/index.js';

const id = z.string().min(1).max(128);
const count = (max: number) =>
  z
    .string()
    .regex(/^\d{1,16}$/)
    .transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n <= max);
const listQuery = z.object({
  collaborationId: id,
  kind: z.enum(['', 'artifact', 'material']).default(''),
  query: z.string().max(200).default(''),
  offset: count(100000).default(0),
  limit: count(100).default(50)
});
const historyQuery = z.object({
  collaborationId: id,
  resourceId: id,
  beforeRevision: count(Number.MAX_SAFE_INTEGER).default(0)
});
export function registerCollaborationResourceRoutes(
  app: FastifyInstance,
  resources: CollaborationResourceService | null,
  _projection: CollaborationResourceProjection | null = null
) {
  const error = (reply: FastifyReply, request: FastifyRequest, status: number, code: string) =>
    reply.code(status).send({ error: { code, message: code, requestId: request.id } });
  const serve = async (
    request: FastifyRequest,
    reply: FastifyReply,
    operation: 'save' | 'list' | 'history' | 'reconcile'
  ) => {
    const principal = request.sessionPrincipal;
    if (!principal) return error(reply, request, 401, 'authentication_required');
    if (!resources) return error(reply, request, 503, 'collaboration_resources_unavailable');
    const actor = { tenantId: principal.user.tenantId, userId: principal.user.id };
    try {
      if (operation === 'save' || operation === 'reconcile')
        return error(reply, request, 410, 'use_session_resources');
      if (operation === 'history') {
        const parsed = historyQuery.safeParse(request.query);
        if (!parsed.success) return error(reply, request, 400, 'resource_invalid');
        const q = parsed.data;
        return reply.send({
          data: await resources.history(actor, q.collaborationId, q.resourceId, q.beforeRevision)
        });
      }
      const parsed = listQuery.safeParse(request.query);
      if (!parsed.success) return error(reply, request, 400, 'resource_invalid');
      return reply.send(await resources.list(actor, parsed.data));
    } catch (cause) {
      const status =
        cause instanceof CollaborationResourceError
          ? {
              resource_invalid: 400,
              resource_conflict: 409,
              resource_not_found: 404,
              collaboration_access_denied: 403
            }[cause.code]
          : 503;
      return error(
        reply,
        request,
        status,
        cause instanceof CollaborationResourceError
          ? cause.code
          : 'collaboration_resources_unavailable'
      );
    }
  };
  const save = (request: FastifyRequest, reply: FastifyReply) => serve(request, reply, 'save');
  const list = (request: FastifyRequest, reply: FastifyReply) => serve(request, reply, 'list');
  const history = (request: FastifyRequest, reply: FastifyReply) =>
    serve(request, reply, 'history');
  const reconcile = (request: FastifyRequest, reply: FastifyReply) =>
    serve(request, reply, 'reconcile');
  app.post('/api/v1/collaboration-resources/reconcile', reconcile);
  app.post('/api/self/v1/collaboration-resources/reconcile', reconcile);
  app.post('/api/v1/collaboration-resources', save);
  app.post('/api/self/v1/collaboration-resources', save);
  app.get('/api/v1/collaboration-resources', list);
  app.get('/api/self/v1/collaboration-resources', list);
  app.get('/api/v1/collaboration-resource-history', history);
  app.get('/api/self/v1/collaboration-resource-history', history);
}
