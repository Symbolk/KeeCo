import { parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { customMcpSchema, customMcpSupply } from './custom-mcp-connector.js';

export interface StandardPluginRoutesOptions {
  /** Explicitly composed persistent service. No memory/default-authority fallback. */
  service: StandardPluginService;
  isMcpOwnedReady?(bindingId: string): boolean;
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
function error(
  reply: FastifyReply,
  code: string,
  status: number,
  reason?: StandardPluginError['reason']
) {
  return reply.code(status).send({ error: { code, ...(reason ? { reason } : {}) } });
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
                  : cause.code === 'activation_failed' || cause.code === 'release_failed'
                    ? 502
                    : cause.code === 'invalid_package'
                      ? 400
                      : 409;
          return error(reply, cause.code, status, cause.reason);
        }
        return error(reply, 'standard_operation_failed', 500);
      }
    };
  app.get(
    '/api/v1/standard-plugins/capabilities',
    handler(async (actor) => {
      await options.service.assertAction(actor, 'import');
      return { import: true, catalog: false };
    })
  );
  app.get(
    '/api/v1/standard-plugins/installations',
    handler((actor) => options.service.listInstallations(actor))
  );
  app.get(
    '/api/v1/standard-plugins/custom-connectors',
    handler(async (actor) => {
      const rows = await options.service.listInstallations(actor);
      return {
        connectors: rows
          .filter(
            ({ installation, revision }) =>
              installation.scopeKind === 'user' &&
              installation.scopeId === actor.subjectId &&
              installation.observedState !== 'tombstoned' &&
              revision.packageKey.startsWith('custom-mcp-')
          )
          .map(({ installation, revision, control }) => ({
            installationId: installation.id,
            packageId: revision.packageId,
            packageKey: revision.packageKey,
            name: revision.originalManifest['description'] || revision.packageKey,
            status:
              installation.observedState === 'active'
                ? control.acquisitions.some(
                    (entry) =>
                      !entry.released &&
                      entry.resourceId &&
                      options.isMcpOwnedReady?.(entry.resourceId)
                  )
                  ? 'active'
                  : 'unavailable'
                : installation.observedState
          }))
      };
    })
  );
  app.post(
    '/api/v1/standard-plugins/custom-connectors',
    handler(async (actor, request) => {
      if (actor.subjectKind !== 'user')
        throw new StandardPluginError('unauthorized', 'A personal owner is required');
      const input = customMcpSchema.parse(request.body);
      // Reuse import/install authority and receipts; no credentials or automatic activation here.
      const { supply, packageKey } = customMcpSupply(actor, input);
      const revision = await options.service.importPackage(
        actor,
        supply,
        `${packageKey}:import`,
        null
      );
      const installation = await options.service.install(actor, {
        packageId: revision.packageId,
        idempotencyKey: `${packageKey}:install`,
        scopeKind: 'user',
        scopeId: actor.subjectId
      });
      return {
        connector: {
          installationId: installation.id,
          packageId: revision.packageId,
          packageKey,
          name: input.name,
          status: installation.observedState
        }
      };
    })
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
