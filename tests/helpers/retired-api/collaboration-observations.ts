import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CollaborationObservationError,
  type CollaborationObservations
} from '../retired-execution/index.js';

const identifier = z.string().trim().min(1).max(256);
const usageQuery = z.object({ collaborationId: identifier });
const activityQuery = usageQuery.extend({
  runId: identifier,
  before: z
    .string()
    .regex(/^\d{1,16}$/)
    .transform(Number)
    .refine(Number.isSafeInteger)
    .optional(),
  beforeActivityId: z.string().max(256).optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .refine((value) => value >= 1 && value <= 200)
    .optional()
});

export function registerCollaborationObservationRoutes(
  app: FastifyInstance,
  observations: CollaborationObservations | null
) {
  const error = (reply: FastifyReply, request: FastifyRequest, status: number, code: string) =>
    reply.code(status).send({ error: { code, message: code, requestId: request.id } });
  const serve = async (
    request: FastifyRequest,
    reply: FastifyReply,
    kind: 'usage' | 'activities'
  ) => {
    const principal = request.sessionPrincipal;
    if (!principal) return error(reply, request, 401, 'authentication_required');
    const actor = { tenantId: principal.user.tenantId, userId: principal.user.id };
    const parsed =
      kind === 'usage'
        ? usageQuery
            .transform((data) => ({ kind: 'usage' as const, data }))
            .safeParse(request.query)
        : activityQuery
            .transform((data) => ({ kind: 'activities' as const, data }))
            .safeParse(request.query);
    if (!parsed.success) return error(reply, request, 400, 'invalid_query');
    if (!observations) return error(reply, request, 503, 'collaboration_observations_unavailable');
    try {
      const result = parsed.data;
      const data =
        result.kind === 'activities'
          ? await observations.activities(actor, {
              collaborationId: result.data.collaborationId,
              runId: result.data.runId,
              before: result.data.before ?? 0,
              beforeActivityId: result.data.beforeActivityId ?? '',
              limit: result.data.limit ?? 50
            })
          : await observations.usage(actor, result.data.collaborationId);
      if (!data) return error(reply, request, 403, 'collaboration_access_denied');
      return reply.send(data);
    } catch (cause) {
      return error(
        reply,
        request,
        503,
        cause instanceof CollaborationObservationError
          ? cause.code
          : 'collaboration_observations_unavailable'
      );
    }
  };
  const usage = (request: FastifyRequest, reply: FastifyReply) => serve(request, reply, 'usage');
  const activities = (request: FastifyRequest, reply: FastifyReply) =>
    serve(request, reply, 'activities');
  app.get('/api/v1/collaboration-usage', usage);
  app.get('/api/self/v1/collaboration-usage', usage);
  app.get('/api/v1/collaboration-activities', activities);
  app.get('/api/self/v1/collaboration-activities', activities);
}
