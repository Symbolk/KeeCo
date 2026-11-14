import type { FastifyInstance } from 'fastify';
import { VideoJobError } from '@keeco/model-gateway';
import type { ModelCatalogRouteOptions } from './model-catalog.js';
import { sendVideoContent } from './gateway-video.js';

/** The existing management identity selects the tenant; task ownership never becomes an admin bypass. */
export function registerModelVideoManagementRoutes(
  app: FastifyInstance,
  options: ModelCatalogRouteOptions
) {
  for (const action of ['list', 'cancel', 'content'] as const) {
    app.route({
      method: action === 'cancel' ? 'POST' : 'GET',
      url: `/api/v1/models/:modelId/video-jobs${action === 'list' ? '' : `/:jobId/${action}`}`,
      handler: async (request, reply) => {
        try {
          const actor = await options.resolveActor(request);
          if (!actor.userId) throw new VideoJobError('authentication_required', 401);
          const gateway = options.videoGateway;
          if (!gateway) throw new VideoJobError('video_gateway_unavailable', 503);
          const principal = {
            tenantId: actor.tenantId,
            userId: actor.userId,
            ...(actor.accountAuthentication
              ? { accountAuthentication: actor.accountAuthentication }
              : {})
          };
          const params = request.params as { modelId: string; jobId?: string };
          if (action === 'list') return { data: await gateway.list(principal, params.modelId) };
          const job = await gateway.get(principal, params.jobId!);
          if ((job.modelCatalogId ?? job.model) !== params.modelId)
            throw new VideoJobError('video_not_found', 404);
          if (action === 'cancel') return gateway.cancel(principal, params.jobId!);
          return sendVideoContent(request, reply, gateway, principal, params.jobId!);
        } catch (error) {
          if (error instanceof VideoJobError)
            return reply
              .code(error.httpStatus)
              .send({ error: { code: error.code, message: error.message } });
          throw error;
        }
      }
    });
  }
}
