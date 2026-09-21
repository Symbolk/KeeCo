import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MemoryError, type MemoryService, type MemoryStoreRecord } from '@keeco/memory';

/**
 * Memory store REST surface (P16 batch 1), ported from the legacy Go
 * `memory/transport/http` + router mounts:
 * - `GET  /api/v1/memory`         — list (workspace.access: member-readable)
 * - `POST /api/v1/memory`         — create (workspace.content.manage)
 * - `GET  /api/v1/memory/detail`  — get by ?id=
 * - `POST /api/v1/memory/update`  — partial update by ?id=
 * - `POST /api/v1/memory/delete`  — delete by ?id= (204)
 * The legacy requirePerm resource-operation port is not published yet (P01);
 * write operations use the interim catalog-admin mapping, same convention as
 * the other pre-P01 management surfaces.
 */

export interface MemoryRouteOptions {
  service: MemoryService;
  resolveActor: (
    request: FastifyRequest
  ) =>
    | { tenantId: string; userId: string; admin: boolean }
    | Promise<{ tenantId: string; userId: string; admin: boolean }>;
}

const MAX_REQUEST_BYTES = 1 << 20; // legacy maxRequestBytes

const ERROR_STATUS: Record<string, number> = {
  memory_name_required: 400,
  tenant_context_required: 401,
  resource_not_found: 404,
  resource_conflict: 409,
  memory_unavailable: 503
};

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  if (error instanceof MemoryError) {
    fail(reply, request, ERROR_STATUS[error.code] ?? 500, error.code, error.message);
    return;
  }
  fail(reply, request, 503, 'memory_unavailable', 'Memory service is unavailable.');
}

/** Legacy storeResponse wire shape. */
function toWire(record: MemoryStoreRecord) {
  return {
    id: record.id,
    tenantId: record.tenantId,
    name: record.name,
    description: record.description,
    scope: record.scope,
    config: record.config,
    enabled: record.enabled,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  };
}

export function registerMemoryRoutes(app: FastifyInstance, options: MemoryRouteOptions): void {
  const { service, resolveActor } = options;

  app.get('/api/v1/memory', async (request, reply) => {
    const actor = await resolveActor(request);
    // Legacy strconv.Atoi: unparsable limits fall back to the default page.
    const raw = (request.query as { limit?: string }).limit;
    const parsed = raw === undefined || raw === '' ? 0 : Number.parseInt(raw, 10);
    const limit = Number.isNaN(parsed) ? 0 : parsed;
    try {
      const items = await service.list(actor.tenantId, limit);
      return reply.send({ data: items.map(toWire) });
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/v1/memory', { bodyLimit: MAX_REQUEST_BYTES }, async (request, reply) => {
    const actor = await resolveActor(request);
    if (!actor.admin) return fail(reply, request, 403, 'forbidden', 'Forbidden.');
    const body = (request.body ?? {}) as {
      name?: string;
      description?: string;
      scope?: string;
      config?: Record<string, unknown>;
    };
    try {
      const record = await service.create(actor.tenantId, {
        name: typeof body.name === 'string' ? body.name : '',
        description: typeof body.description === 'string' ? body.description : '',
        scope: typeof body.scope === 'string' ? body.scope : '',
        config: body.config ?? {}
      });
      return reply.code(201).send(toWire(record));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.get('/api/v1/memory/detail', async (request, reply) => {
    const actor = await resolveActor(request);
    const id = (request.query as { id?: string }).id ?? '';
    try {
      return reply.send(toWire(await service.get(actor.tenantId, id)));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/v1/memory/update', { bodyLimit: MAX_REQUEST_BYTES }, async (request, reply) => {
    const actor = await resolveActor(request);
    if (!actor.admin) return fail(reply, request, 403, 'forbidden', 'Forbidden.');
    const id = (request.query as { id?: string }).id ?? '';
    const body = (request.body ?? {}) as {
      name?: string;
      description?: string;
      scope?: string;
      config?: Record<string, unknown>;
      enabled?: boolean;
    };
    try {
      const record = await service.update(actor.tenantId, id, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.scope !== undefined ? { scope: body.scope } : {}),
        ...(body.config !== undefined ? { config: body.config } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {})
      });
      return reply.send(toWire(record));
    } catch (error) {
      return sendError(error, request, reply);
    }
  });

  app.post('/api/v1/memory/delete', async (request, reply) => {
    const actor = await resolveActor(request);
    if (!actor.admin) return fail(reply, request, 403, 'forbidden', 'Forbidden.');
    const id = (request.query as { id?: string }).id ?? '';
    try {
      await service.delete(actor.tenantId, id);
      return reply.code(204).send();
    } catch (error) {
      return sendError(error, request, reply);
    }
  });
}
