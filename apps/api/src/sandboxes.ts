import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Sandbox fleet operations — the center/v1/ops sandbox lifecycle surface.
 * This profile has no running sandbox fleet (the P07 isolation plane has
 * macOS Seatbelt for process isolation but no independently managed sandbox
 * instances), so every endpoint serves an honest empty/degraded projection:
 * the fleet list is empty, the diagnostic bundle reports the isolation
 * capability without instances, and repair/dry-run answer the honest
 * unavailable code until the sandbox fleet adapter composes.
 */

export interface SandboxRouteOptions {
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerSandboxRoutes(app: FastifyInstance, options: SandboxRouteOptions): void {
  const { authorize, resolveActor } = options;

  const requirePermission = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    if (!(await authorize(actor, permission))) {
      reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
      return null;
    }
    return actor;
  };

  app.get('/api/center/v1/sandboxes', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.send({
      scope: 'platform',
      generatedAt: new Date().toISOString(),
      sandboxes: [],
      nextCursor: null
    });
  });

  app.get('/api/center/v1/sandboxes/detail', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { sandboxId?: string }).sandboxId ?? '').trim();
    return reply.code(404).send({
      error: {
        code: 'sandbox_not_found',
        message: `Sandbox ${id} not found (no fleet is composed).`
      }
    });
  });

  app.post('/api/center/v1/sandboxes/diagnose', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'sandbox_fleet_unavailable',
        message: 'Sandbox diagnostics require the sandbox fleet adapter; none is composed.'
      }
    });
  });

  app.post('/api/center/v1/sandboxes/fleet/dry-run', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'sandbox_fleet_unavailable',
        message: 'Fleet dry-run requires the sandbox fleet adapter; none is composed.'
      }
    });
  });

  app.post('/api/center/v1/sandboxes/repair/preview', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.code(503).send({
      error: {
        code: 'sandbox_fleet_unavailable',
        message: 'Repair preview requires the sandbox fleet adapter; none is composed.'
      }
    });
  });
}
