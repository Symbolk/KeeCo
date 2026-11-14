import { packageArchiveOwner } from './package-archive.js';
import { skillPluginSupply } from './skill-plugin-supply.js';
import { decodePluginFiles, pluginFilesSchema } from './plugin-upload.js';
import { standardPluginCatalogEntry } from './standard-plugin-catalog-entry.js';
import { initializeHostBundle, type HostBundle } from './builtin-bundles.js';
import {
  parseAgentPluginPackage,
  toStandardPackageSupply,
  toBundlePackageSupply
} from '@keeco/imports';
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
  hostBundles?: readonly HostBundle[] | undefined;
  sharedMcpPackages?: readonly string[] | undefined;
  builtins?: readonly {
    key: string;
    bundle: HostBundle;
    scope(actor: StandardActor): Promise<'tenant' | 'user'>;
    presentation?(
      actor: StandardActor
    ): Promise<{ localAccounts?: boolean; calendarSource?: string; enterpriseId?: string }>;
  }[];
  customMcpPrograms?(): readonly string[];
  isMcpOwnedReady?(bindingId: string): boolean;
  resolveActor(request: FastifyRequest): Promise<StandardActor | null> | StandardActor | null;
}
const bodySchema = z.strictObject({
  format: z.enum(['agent-plugins', 'bundle', 'skill']).optional(),
  idempotencyKey: z.string().min(1).max(200),
  expectedHeadDigest: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .nullable()
    .optional(),
  files: pluginFilesSchema,
  directories: z.array(z.string().min(1).max(1024)).max(4096).optional()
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
const enableSchema = lifecycleSchema.extend({
  approvedDigest: z
    .string()
    .regex(/^sha256:[a-f0-9]{64}$/)
    .optional()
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
    handler(async (actor, request, reply) => {
      if ((request.query as { scope?: string }).scope === 'own') {
        const owner = packageArchiveOwner(request);
        if (!owner || !(await options.service.isCatalogOwner(actor, owner)))
          return error(reply, 'personal_plugin_catalog_required', 403);
      }
      await options.service.assertAction(actor, 'import');
      return { import: true, catalog: true };
    })
  );
  app.get(
    '/api/v1/standard-plugins/packages',
    handler(async (actor) => {
      const revisions = await options.service.listRevisions(actor);
      const builtins = options.builtins ?? [];
      const bundles = options.hostBundles ?? builtins.map((offer) => offer.bundle);
      const packages = await Promise.all(
        revisions.map(async (revision) => {
          const host = builtins.find(
            (row) =>
              row.bundle.supply.packageKey === revision.packageKey &&
              row.bundle.supply.digest === revision.digest
          );
          return {
            packageId: revision.packageId,
            packageKey: revision.packageKey,
            ...(options.sharedMcpPackages?.includes(revision.packageKey)
              ? { sharesMcpTools: true }
              : {}),
            originalVersion: revision.originalVersion,
            digest: revision.digest,
            ...(host ? { builtin: host.key, ...(await host.presentation?.(actor)) } : {}),
            ...standardPluginCatalogEntry(revision, bundles)
          };
        })
      );
      return {
        packages,
        ...(builtins.length
          ? {
              builtins: builtins.map(({ key, bundle }) => ({
                ...standardPluginCatalogEntry(bundle.supply, bundles),
                key,
                packageKey: bundle.supply.packageKey,
                digest: bundle.supply.digest,
                version: bundle.supply.originalVersion
              }))
            }
          : {})
      };
    })
  );
  if (options.builtins?.length) {
    app.post(
      '/api/v1/standard-plugins/builtins/:key/install',
      handler(async (actor, request) => {
        const { key } = z.object({ key: z.string() }).parse(request.params);
        const host = options.builtins?.find((row) => row.key === key);
        if (!host) throw new StandardPluginError('not_found', 'Unknown host bundle');
        const scopeKind = await host.scope(actor);
        await options.service.assertAction(actor, 'install', {
          packageKey: host.bundle.supply.packageKey,
          scopeKind,
          scopeId: scopeKind === 'tenant' ? null : actor.subjectId
        });
        const result = await initializeHostBundle(options.service, actor, host.bundle, {
          scopeKind,
          enabled: false
        });
        const state = await options.service.inspect(actor, result.id);
        if (state.revision.digest !== host.bundle.supply.digest)
          throw new StandardPluginError(
            'conflict',
            'Installed revision differs from the shipped bundle'
          );
        return result;
      })
    );
  }
  app.get(
    '/api/v1/standard-plugins/updates',
    handler(async (actor) => ({
      packageKeys: await options.service.updatablePackages(
        actor,
        new Map(
          options.builtins?.map(({ bundle }) => [bundle.supply.packageKey, bundle.supply.digest])
        )
      )
    }))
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
        stdioPrograms: options.customMcpPrograms?.() ?? [],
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
            status: ['active', 'partially_active'].includes(installation.observedState)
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
    handler(async (actor, request, reply) => {
      if (actor.subjectKind !== 'user')
        throw new StandardPluginError('unauthorized', 'A personal owner is required');
      const own = (request.query as { scope?: string }).scope === 'own';
      const archiveOwner = own ? packageArchiveOwner(request) : null;
      if (own && (!archiveOwner || !(await options.service.isCatalogOwner(actor, archiveOwner))))
        return error(reply, 'personal_plugin_catalog_required', 403);
      const input = customMcpSchema.parse(request.body);
      if (input.transport === 'stdio' && !options.customMcpPrograms?.().includes(input.command))
        return error(reply, 'mcp_program_unavailable', 400);
      // Reuse import/install authority and receipts; no credentials or automatic activation here.
      const { supply, packageKey } = customMcpSupply(actor, input);
      const revision = await options.service.importPackage(
        actor,
        supply,
        `${packageKey}:import`,
        null,
        archiveOwner ?? undefined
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
    { bodyLimit: 96 * 1024 * 1024 },
    handler(async (actor, request, reply) => {
      const own = (request.query as { scope?: string }).scope === 'own';
      const archiveOwner = own ? packageArchiveOwner(request) : null;
      if (own && (!archiveOwner || !(await options.service.isCatalogOwner(actor, archiveOwner))))
        return error(reply, 'personal_plugin_catalog_required', 403);
      const body = bodySchema.parse(request.body);
      // Request byte staging is an immutable in-memory snapshot; filesystem roots cannot be supplied.
      const files = decodePluginFiles(body.files);
      const parsed =
        body.format === 'bundle' || body.format === 'skill'
          ? null
          : parseAgentPluginPackage({
              market: 'agent-plugins',
              files,
              ...(body.directories ? { directories: body.directories } : {})
            });
      if (parsed && !parsed.ok) return error(reply, 'invalid_package', 400);
      let supply:
        ReturnType<typeof toStandardPackageSupply> | ReturnType<typeof toBundlePackageSupply>;
      try {
        supply =
          body.format === 'skill'
            ? skillPluginSupply(files)
            : parsed?.ok
              ? toStandardPackageSupply(parsed.pkg)
              : toBundlePackageSupply(files);
      } catch {
        throw new StandardPluginError(
          'invalid_package',
          'Package extension or code inventory is invalid'
        );
      }
      if (body.format === 'skill' || archiveOwner) {
        await options.service.assertAction(actor, 'import', { packageKey: supply.packageKey });
        const revisions = (await options.service.listRevisions(actor)).filter(
          (revision) => revision.packageKey === supply.packageKey
        );
        const head = revisions[0];
        if (
          head &&
          !revisions.some((revision) => revision.digest === supply.digest) &&
          body.expectedHeadDigest !== head.digest
        )
          return reply.code(409).send({
            error: {
              code: body.format === 'skill' ? 'skill_version_exists' : 'archive_version_exists',
              expectedHeadDigest: head.digest
            }
          });
      }
      const revision = await options.service.importPackage(
        actor,
        supply,
        body.idempotencyKey,
        body.expectedHeadDigest ?? null,
        ...(archiveOwner ? ([archiveOwner] as const) : [])
      );
      return { revision, executable: false };
    })
  );
  app.post(
    '/api/v1/standard-plugins/packages/:id/code-approval',
    handler(async (actor, request) => {
      const { id } = paramsSchema.parse(request.params);
      const body = z
        .strictObject({ digest: z.string().regex(/^sha256:[a-f0-9]{64}$/), approved: z.boolean() })
        .parse(request.body);
      await options.service.setCodeApproval(actor, id, body.digest, body.approved);
      return { approved: body.approved, digest: body.digest };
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
        ...(body.scopeId !== undefined
          ? { scopeId: body.scopeId }
          : body.scopeKind === 'user'
            ? { scopeId: actor.subjectId }
            : {})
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
        if (action === 'enable') {
          const body = enableSchema.parse(request.body);
          return options.service.enable(
            actor,
            id,
            body.expectedControlVersion,
            body.approvedDigest
          );
        }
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
