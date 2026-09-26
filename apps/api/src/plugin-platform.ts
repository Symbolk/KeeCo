import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  PluginPlatformError,
  pluginInstallSchema,
  pluginLifecycleSchema,
  pluginPackageRegisterSchema,
  type PluginPlatformService
} from '@keeco/plugin-platform';

/**
 * Plugin platform REST surface (P10 batch 2). Tenant-admin only. Mutations
 * carry the legacy concurrency contract: installs require the Idempotency-Key
 * header, lifecycle transitions require expectedControlVersion in the body.
 * The service owns all semantics; this file only validates and maps errors.
 */

export interface PluginPlatformActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly admin: boolean;
}

export interface PluginPlatformRouteOptions {
  service: PluginPlatformService;
  resolveActor: (request: FastifyRequest) => PluginPlatformActor | Promise<PluginPlatformActor>;
}

interface QueryParams {
  current?: string;
  pageSize?: string;
  [key: string]: string | undefined;
}

function envelope<T>(
  rows: T[],
  query: QueryParams
): { data: T[] } | { data: T[]; pagination: unknown } {
  if (query['current'] === undefined && query['pageSize'] === undefined) return { data: rows };
  const current = Math.max(Number(query['current'] ?? 1) || 1, 1);
  const pageSize = Math.min(Math.max(Number(query['pageSize'] ?? 20) || 20, 1), 200);
  const start = (current - 1) * pageSize;
  return {
    data: rows.slice(start, start + pageSize),
    pagination: { current, pageSize, total: rows.length }
  };
}

function fail(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  return reply.code(status).send({ error: { code, message, requestId: request.id } });
}

const ERROR_STATUS: Record<string, number> = {
  plugin_not_found: 404,
  plugin_conflict: 409,
  plugin_control_version_conflict: 409,
  plugin_withdrawn: 409,
  plugin_dependency_cycle: 422,
  plugin_dependency_missing: 422,
  plugin_dependency_conflict: 422,
  plugin_peer_conflict: 422,
  plugin_untrusted_activation: 403,
  plugin_activation_failed: 502,
  plugin_release_failed: 500,
  plugin_invalid_state: 400
};

function sendPluginError(error: unknown, request: FastifyRequest, reply: FastifyReply): boolean {
  if (!(error instanceof PluginPlatformError)) return false;
  fail(reply, request, ERROR_STATUS[error.code] ?? 400, error.code, error.message);
  return true;
}

function requireAdmin(
  actor: PluginPlatformActor,
  request: FastifyRequest,
  reply: FastifyReply
): boolean {
  if (actor.admin) return true;
  fail(reply, request, 403, 'plugin_unauthorized', 'Tenant admin scope required');
  return false;
}

export function registerPluginPlatformRoutes(
  app: FastifyInstance,
  options: PluginPlatformRouteOptions
): void {
  const { service, resolveActor } = options;

  const handle = async <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    fn: () => Promise<T>
  ): Promise<FastifyReply | T> => {
    try {
      return await fn();
    } catch (error) {
      if (sendPluginError(error, request, reply)) return reply;
      throw error;
    }
  };

  // ---- /api/v1/plugin-packages (import = metadata only) ----

  app.get('/api/v1/plugin-packages', async (request, reply) => {
    const who = await resolveActor(request);
    if (!requireAdmin(who, request, reply)) return reply;
    const rows = await service.listPackages(who.tenantId);
    return envelope(rows, request.query as QueryParams);
  });

  app.post('/api/v1/plugin-packages', async (request, reply) => {
    const who = await resolveActor(request);
    if (!requireAdmin(who, request, reply)) return reply;
    const parsed = pluginPackageRegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(reply, request, 400, 'plugin_invalid_request', 'Request body failed validation');
    }
    return handle(request, reply, async () => {
      const record = await service.registerPackage({
        tenantId: who.tenantId,
        sourceNamespace: parsed.data.sourceNamespace,
        packageKey: parsed.data.packageKey,
        version: parsed.data.version,
        digest: parsed.data.digest,
        kind: parsed.data.kind,
        ...(parsed.data.trust !== undefined ? { trust: parsed.data.trust } : {}),
        ...(parsed.data.manifest !== undefined ? { manifest: parsed.data.manifest } : {}),
        ...(parsed.data.dependencies !== undefined
          ? {
              dependencies: parsed.data.dependencies.map((dependency) => ({
                sourceNamespace: dependency.sourceNamespace,
                packageKey: dependency.packageKey,
                ...(dependency.version !== undefined ? { version: dependency.version } : {}),
                ...(dependency.optional !== undefined ? { optional: dependency.optional } : {})
              }))
            }
          : {})
      });
      return reply.code(201).send({ data: record });
    });
  });

  // ---- /api/v1/plugin-installations ----

  app.get('/api/v1/plugin-installations', async (request, reply) => {
    const who = await resolveActor(request);
    if (!requireAdmin(who, request, reply)) return reply;
    const rows = await service.listInstallations(who.tenantId);
    return envelope(rows, request.query as QueryParams);
  });

  app.get<{ Params: { id: string } }>(
    '/api/v1/plugin-installations/:id/owners',
    async (request, reply) => {
      const who = await resolveActor(request);
      if (!requireAdmin(who, request, reply)) return reply;
      return handle(request, reply, async () => ({
        data: await service.ownerStatus(who.tenantId, request.params.id)
      }));
    }
  );

  app.post('/api/v1/plugin-installations', async (request, reply) => {
    const who = await resolveActor(request);
    if (!requireAdmin(who, request, reply)) return reply;
    const idempotencyKey = request.headers['idempotency-key'];
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
      return fail(
        reply,
        request,
        400,
        'plugin_invalid_request',
        'Idempotency-Key header is required'
      );
    }
    const parsed = pluginInstallSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(reply, request, 400, 'plugin_invalid_request', 'Request body failed validation');
    }
    return handle(request, reply, async () => {
      const result = await service.install({
        tenantId: who.tenantId,
        packageId: parsed.data.packageId,
        scopeKind: parsed.data.scopeKind,
        scopeId: parsed.data.scopeId ?? null,
        idempotencyKey
      });
      return reply.code(result.replayed ? 200 : 201).send({ data: result.installation });
    });
  });

  for (const action of ['enable', 'disable', 'uninstall'] as const) {
    app.post(`/api/v1/plugin-installations/${action}`, async (request, reply) => {
      const who = await resolveActor(request);
      if (!requireAdmin(who, request, reply)) return reply;
      const parsed = pluginLifecycleSchema.safeParse(request.body);
      if (!parsed.success) {
        return fail(
          reply,
          request,
          400,
          'plugin_invalid_request',
          'Request body failed validation (id + expectedControlVersion required)'
        );
      }
      return handle(request, reply, async () => {
        const { id, expectedControlVersion, reason } = parsed.data;
        const record =
          action === 'enable'
            ? await service.enable(who.tenantId, id, expectedControlVersion)
            : action === 'disable'
              ? await service.disable(who.tenantId, id, expectedControlVersion)
              : await service.uninstall(
                  who.tenantId,
                  id,
                  expectedControlVersion,
                  reason ?? 'operator request'
                );
        return { data: record };
      });
    });
  }
}
