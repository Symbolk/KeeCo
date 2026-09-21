import type { FastifyInstance } from 'fastify';
import { buildRuntimeModeCatalog } from '@keeco/agent-platform';

export interface RuntimeModeRouteOptions {
  /**
   * Harness contracts the platform can currently satisfy. Honest readiness:
   * a mode whose required contracts are not satisfied stays listed but
   * unavailable with a reason (the imported frontend renders it disabled).
   */
  satisfiedContracts: ReadonlySet<string>;
}

/**
 * Legacy `GET /api/runtime/v1/runtime-modes` catalog projection consumed by
 * `src/client/shared/api/runtimeModes.ts`. Catalog identity is per
 * (tenant, user), so the route requires the session guard.
 */
export function registerRuntimeModeRoutes(
  app: FastifyInstance,
  options: RuntimeModeRouteOptions
): void {
  app.get('/api/runtime/v1/runtime-modes', async (request, reply) => {
    const principal = request.sessionPrincipal;
    if (!principal) {
      return reply.code(401).send({
        error: {
          code: 'E100002',
          message: 'Authentication required',
          requestId: request.id
        }
      });
    }
    return reply.send(
      buildRuntimeModeCatalog(principal.user.tenantId, principal.user.id, {
        satisfiedContracts: options.satisfiedContracts
      })
    );
  });
}
