import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import { reconcileStandardMarketCatalog } from './standard-market-catalog-projection.js';

export interface StandardPluginRoutesOptions {
  /** Explicitly composed persistent service. No memory/default-authority fallback. */
  service: StandardPluginService;
  /** Market projection is repaired on idempotent import replay and catalog reads. */
  marketPool?: Pool;
  catalogAvailable?: boolean;
  resolveActor(request: FastifyRequest): Promise<StandardActor | null> | StandardActor | null;
}
const bodySchema = z.strictObject({
  idempotencyKey: z.string().min(1).max(200),
  expectedHeadDigest: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .nullable()
    .optional(),
  files: z
    .array(
      z.strictObject({ path: z.string().min(1).max(1024), contentBase64: z.string().max(2796204) })
    )
    .min(1)
    .max(512),
  directories: z.array(z.string().min(1).max(1024)).max(512).optional()
});
const installSchema = z.strictObject({
  packageId: z.string().min(1),
  idempotencyKey: z.string().min(1).max(200),
  scopeKind: z.enum(['tenant', 'workspace', 'user']).optional(),
  scopeId: z.string().min(1).nullable().optional()
});
const lifecycleSchema = z.strictObject({
  expectedControlVersion: z.number().int().positive(),
  targetPackageId: z.string().min(1).optional(),
  reason: z.string().max(500).optional()
});
const paramsSchema = z.strictObject({ id: z.string().min(1) });
function error(reply: FastifyReply, code: string, status: number) {
  return reply.code(status).send({ error: { code } });
}
/** Root registers only after authenticated actor resolver + durable store + Artifact service composition. */
export function registerStandardPluginRoutes(
  app: FastifyInstance,
  options: StandardPluginRoutesOptions
): void {
  const handler =
    (
      run: (actor: StandardActor, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>
    ) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (options.service.durability === 'memory')
        return error(reply, 'persistent_platform_required', 503);
      const actor = await options.resolveActor(request);
      if (!actor) return error(reply, 'unauthenticated', 401);
      try {
        return await run(actor, request, reply);
      } catch (cause) {
        if (cause instanceof z.ZodError) return error(reply, 'invalid_request', 400);
        if (cause instanceof StandardPluginError) {
          const status =
            cause.code === 'unauthorized'
              ? 403
              : cause.code === 'not_found'
                ? 404
                : cause.code === 'owner_unavailable'
                  ? 503
                  : cause.code === 'invalid_package'
                    ? 400
                    : 409;
          return error(reply, cause.code, status);
        }
        return error(reply, 'standard_operation_failed', 500);
      }
    };
  app.get(
    '/api/v1/standard-plugins/capabilities',
    handler(async (actor) => {
      await options.service.assertAction(actor, 'import');
      return { import: true, catalog: options.catalogAvailable ?? Boolean(options.marketPool) };
    })
  );
  app.get(
    '/api/v1/standard-plugins/installations',
    handler((actor) => options.service.listInstallations(actor))
  );
  app.post(
    '/api/v1/standard-plugins/imports',
    { bodyLimit: 24 * 1024 * 1024 },
    handler(async (actor, request, reply) => {
      const body = bodySchema.parse(request.body);
      // Request byte staging is an immutable in-memory snapshot; filesystem roots cannot be supplied.
      const files = body.files.map((file) => {
        const bytes = Buffer.from(file.contentBase64, 'base64');
        if (bytes.toString('base64') !== file.contentBase64)
          throw new StandardPluginError('invalid_package', 'Non-canonical base64');
        return { path: file.path, content: Uint8Array.from(bytes) };
      });
      const parsed = parseAgentPluginPackage({
        market: 'agent-plugins',
        files,
        ...(body.directories ? { directories: body.directories } : {})
      });
      if (!parsed.ok) return error(reply, 'invalid_package', 400);
      let supply: ReturnType<typeof toStandardPackageSupply>;
      try {
        supply = toStandardPackageSupply(parsed.pkg);
      } catch {
        throw new StandardPluginError(
          'invalid_package',
          'Package extension or code inventory is invalid'
        );
      }
      const revision = await options.service.importPackage(
        actor,
        supply,
        body.idempotencyKey,
        body.expectedHeadDigest ?? null
      );
      if (options.marketPool)
        await reconcileStandardMarketCatalog(options.marketPool, actor.tenantId, [revision]);
      return { revision, executable: false };
    })
  );
  app.post(
    '/api/v1/standard-plugins/installations',
    handler(async (actor, request) => {
      const body = installSchema.parse(request.body);
      return options.service.install(actor, {
        packageId: body.packageId,
        idempotencyKey: body.idempotencyKey,
        ...(body.scopeKind !== undefined ? { scopeKind: body.scopeKind } : {}),
        ...(body.scopeId !== undefined ? { scopeId: body.scopeId } : {})
      });
    })
  );
  app.get(
    '/api/v1/standard-plugins/installations/:id',
    handler(async (actor, request) =>
      options.service.inspect(actor, paramsSchema.parse(request.params).id)
    )
  );
  for (const action of ['enable', 'disable', 'upgrade', 'revoke', 'recover'] as const) {
    app.post(
      `/api/v1/standard-plugins/installations/:id/${action}`,
      handler(async (actor, request) => {
        const { id } = paramsSchema.parse(request.params);
        const body = lifecycleSchema.parse(request.body);
        if (action === 'upgrade') {
          if (!body.targetPackageId)
            throw new StandardPluginError('invalid_package', 'Explicit target required');
          return options.service.upgrade(
            actor,
            id,
            body.expectedControlVersion,
            body.targetPackageId
          );
        }
        if (action === 'revoke')
          return options.service.revoke(actor, id, body.expectedControlVersion, body.reason ?? '');
        return options.service[action](actor, id, body.expectedControlVersion);
      })
    );
  }
}
