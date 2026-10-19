import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { buildRuntimeModeCatalog, type RuntimeModeReadiness } from '@keeco/plugins/builtin/agents';

/** The native driver is a real ReAct loop: model → admitted tools → model. */
export function nativeRuntimeModeReadiness(modelAvailable: boolean): RuntimeModeReadiness {
  return {
    satisfiedContracts: new Set(modelAvailable ? ['harness.model.v1', 'harness.planner.v1'] : []),
    executableModes: new Set(modelAvailable ? ['adaptive'] : [])
  };
}

export interface RuntimeModeRouteOptions {
  resolveActor?: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  /**
   * Harness contracts the platform can currently satisfy. Honest readiness:
   * a mode whose required contracts are not satisfied stays listed but
   * unavailable with a reason (the imported frontend renders it disabled).
   */
  resolveReadiness: (principal: {
    tenantId: string;
    userId: string;
  }) => Promise<RuntimeModeReadiness> | RuntimeModeReadiness;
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
  const catalog = async (request: FastifyRequest, reply: FastifyReply) => {
    const principal = options.resolveActor
      ? options.resolveActor(request)
      : request.sessionPrincipal
        ? {
            tenantId: request.sessionPrincipal.user.tenantId,
            userId: request.sessionPrincipal.user.id
          }
        : null;
    if (!principal) {
      return reply.code(401).send({
        error: {
          code: 'E100002',
          message: 'Authentication required',
          requestId: request.id
        }
      });
    }
    const readiness = await options.resolveReadiness({
      tenantId: principal.tenantId,
      userId: principal.userId
    });
    return reply.send(buildRuntimeModeCatalog(principal.tenantId, principal.userId, readiness));
  };
  app.get('/api/v1/runtime-modes', catalog);
  app.get('/api/runtime/v1/runtime-modes', catalog);
}
