import type { ArtifactService } from '@keeco/artifacts';
import { newEntityId } from '@keeco/ids';
import { documentAssetLocalization, localizedAssetField, mcpFrameworks } from '@keeco/contracts';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import {
  linKeeMemConnection,
  type LibraryAccess,
  type MemoryLibraryRegistration
} from '@keeco/plugins/builtin/memory/public';
import { ownedMemoryLibraryComponent } from './memory-library-tools.js';
import { packageArchiveOwner } from './package-archive.js';
import { skillPluginSupply } from './skill-plugin-supply.js';
import { decodePluginFiles, pluginFilesSchema } from './plugin-upload.js';
import { standardPluginCatalogEntry } from './standard-plugin-catalog-entry.js';
import { hostBundleInstallKey, initializeHostBundle, type HostBundle } from './builtin-bundles.js';
import {
  parseAgentPluginPackage,
  toStandardPackageSupply,
  toBundlePackageSupply
} from '@keeco/imports';
import {
  StandardPluginError,
  type StandardActor,
  type StandardPackageSupply,
  type StandardPluginService
} from '@keeco/plugin-platform';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { customMcpSchema, customMcpSupply } from './custom-mcp-connector.js';

import { connectedComponentIds, mcpRegistry, type McpRegistrySources } from './mcp-registry.js';

export interface StandardPluginRoutesOptions {
  mcpRegistry?: McpRegistrySources;
  /** Explicitly composed persistent service. No memory/default-authority fallback. */
  service: StandardPluginService;
  hostBundles?: readonly HostBundle[] | undefined;
  syncShippedRevisions?: boolean;
  sharedMcpPackages?: readonly string[] | undefined;
  documents?: Pick<ArtifactService, 'open'>;
  connectedMcp?(actor: StandardActor): Promise<
    readonly {
      installationId: string;
      controlVersion: number;
      packageDigest: string;
      componentId: string;
    }[]
  >;
  skillOrigins?(request: FastifyRequest): Promise<
    readonly {
      installationId: string;
      packageId: string;
      label: string;
    }[]
  >;
  builtins?: readonly (({ bundle: HostBundle } | { agentPlugin: StandardPackageSupply }) & {
    key: string;
    scope(actor: StandardActor): Promise<'tenant' | 'user'>;
    presentation?(
      actor: StandardActor
    ): Promise<{ localAccounts?: boolean; calendarSource?: string; enterpriseId?: string }>;
  })[];
  browsableMemoryLibraries?(actor: StandardActor): Promise<ReadonlyMap<string, LibraryAccess>>;
  customMcpPrograms?(): readonly string[];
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
  const offers = (options.builtins ?? []).map((offer) => ({
    ...offer,
    supply: 'bundle' in offer ? offer.bundle.supply : offer.agentPlugin
  }));
  const hostOffers = offers.filter((offer) => 'bundle' in offer);
  const bundles = options.hostBundles ?? hostOffers.map((offer) => offer.bundle);
  async function registerMcp(
    actor: StandardActor,
    input: z.infer<typeof customMcpSchema>,
    archiveOwner?: NonNullable<ReturnType<typeof packageArchiveOwner>>
  ) {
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
      plugin: {
        installationId: installation.id,
        packageId: revision.packageId,
        packageKey,
        name: input.name,
        status: installation.observedState
      }
    };
  }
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
      // An imported head keeps its own manifest and installation/upgrade path.
      const catalogOffers = offers.filter((offer) => {
        if ('bundle' in offer) return true;
        const head = revisions.find((revision) => revision.packageKey === offer.supply.packageKey);
        return !head || head.digest === offer.supply.digest;
      });
      const packages = await Promise.all(
        revisions.map(async (revision) => {
          const host = offers.find(
            (row) =>
              row.supply.packageKey === revision.packageKey && row.supply.digest === revision.digest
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
            ...standardPluginCatalogEntry(revision, bundles, host?.supply)
          };
        })
      );
      return {
        packages,
        ...(catalogOffers.length
          ? {
              builtins: catalogOffers.map(({ key, supply }) => ({
                ...standardPluginCatalogEntry(supply, bundles, supply),
                key,
                packageKey: supply.packageKey,
                digest: supply.digest,
                version: supply.originalVersion
              }))
            }
          : {})
      };
    })
  );
  app.get(
    '/api/v1/standard-plugins/packages/:id/skill-document',
    handler(async (actor, request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { component } = z
        .object({ component: z.string().min(1).max(256) })
        .parse(request.query);
      const asset = await options.service.skillDocumentAsset(actor, id, component);
      if (!options.documents)
        throw new StandardPluginError('owner_unavailable', 'Package documentation unavailable');
      const { record, stream } = await options.documents.open(actor.tenantId, asset.artifactId);
      if (
        record.digest !== asset.digest ||
        record.sizeBytes !== asset.sizeBytes ||
        asset.sizeBytes > 2 * 1024 * 1024
      )
        throw new StandardPluginError('asset_unavailable', 'Package document changed');
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > asset.sizeBytes)
          throw new StandardPluginError('asset_unavailable', 'Invalid document size');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (size !== asset.sizeBytes || `sha256:${sha256BytesHex(bytes)}` !== asset.digest)
        throw new StandardPluginError('asset_unavailable', 'Invalid document digest');
      return reply
        .header('cache-control', 'private, no-store')
        .send({ content: bytes.toString('utf8') });
    })
  );
  if (offers.length) {
    app.post(
      '/api/v1/standard-plugins/builtins/:key/install',
      handler(async (actor, request) => {
        const { key } = z.object({ key: z.string() }).parse(request.params);
        const host = offers.find((row) => row.key === key);
        if (!host) throw new StandardPluginError('not_found', 'Unknown shipped plugin');
        const scopeKind = await host.scope(actor);
        await options.service.assertAction(actor, 'install', {
          packageKey: host.supply.packageKey,
          scopeKind,
          scopeId: scopeKind === 'tenant' ? null : actor.subjectId
        });
        if ('agentPlugin' in host) {
          if (actor.subjectKind !== 'user')
            throw new StandardPluginError('unauthorized', 'A personal owner is required');
          const { idempotencyKey = newEntityId() } = z
            .object({ idempotencyKey: installSchema.shape.idempotencyKey.optional() })
            .parse(request.body ?? {});
          const revision = await options.service.importPackage(
            actor,
            host.supply,
            'shipped:' + host.supply.digest
          );
          return options.service.install(actor, {
            packageId: revision.packageId,
            idempotencyKey,
            scopeKind,
            scopeId: scopeKind === 'user' ? actor.subjectId : null
          });
        }
        const result = await initializeHostBundle(options.service, actor, host.bundle, {
          scopeKind,
          enabled: false
        });
        const state = await options.service.inspect(actor, result.id);
        if (state.revision.digest !== host.supply.digest)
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
        new Map(hostOffers.map(({ supply }) => [supply.packageKey, supply.digest]))
      )
    }))
  );
  app.get(
    '/api/v1/standard-plugins/installations',
    handler(async (actor, request) => {
      const rows = await options.service.listInstallations(actor);
      const inventory = (request.query as { inventory?: string }).inventory;
      const ready =
        inventory === 'mcp' &&
        rows.some((row) => row.revision.components.some((c) => c.kind === 'mcp-server'))
          ? ((await options.connectedMcp?.(actor)) ?? [])
          : [];
      const origins = inventory === 'skills' ? ((await options.skillOrigins?.(request)) ?? []) : [];

      const shipped = new Map(
        options.hostBundles?.map(({ supply }) => [supply.packageKey, supply.digest])
      );
      return rows.map((row) => {
        const { installation, revision } = row;
        const digest = shipped.get(revision.packageKey);
        const skillOrigin = origins.find(
          (o) => o.installationId === installation.id && o.packageId === revision.packageId
        );
        const inventoryRow = {
          ...row,
          ...(skillOrigin ? { skillOrigin: skillOrigin.label } : {}),
          ...(inventory === 'mcp'
            ? {
                connectedComponentIds: connectedComponentIds(row, ready)
              }
            : {})
        };
        return options.syncShippedRevisions &&
          digest &&
          installation.scopeKind === 'user' &&
          installation.scopeId === actor.subjectId &&
          installation.idempotencyKey === hostBundleInstallKey(revision.packageKey, 'user')
          ? { ...inventoryRow, managedRevisionDigest: digest }
          : inventoryRow;
      });
    })
  );
  app.get(
    '/api/v1/standard-plugins/mcp-registry',
    handler(async (actor, request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const owner = request.localActor;
      const inventory =
        owner && owner.userId === actor.subjectId && owner.tenantId === actor.tenantId
          ? await options.mcpRegistry?.local?.(owner.ownerId)
          : undefined;
      const entries = await mcpRegistry(
        actor,
        inventory
          ? {
              ...options,
              mcpRegistry: {
                ...options.mcpRegistry,
                listeners: inventory.listeners,
                discovery: [...(options.mcpRegistry?.discovery ?? []), ...inventory.listeners]
              }
            }
          : options
      );
      const outbound = await options.mcpRegistry?.outbound?.(actor);
      return {
        entries,
        ...(inventory ? { local: inventory } : {}),
        ...(outbound ? { outbound } : {})
      };
    })
  );
  app.get(
    '/api/v1/standard-plugins/mcp-registry/client-installations',
    handler(async (actor, request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const owner = request.localActor;
      if (
        !owner ||
        owner.userId !== actor.subjectId ||
        owner.tenantId !== actor.tenantId ||
        !options.mcpRegistry?.installations
      )
        return error(reply, 'personal_host_required', 403);
      return { installations: await options.mcpRegistry.installations() };
    })
  );
  app.post(
    '/api/v1/standard-plugins/mcp-registry/framework',
    handler(async (actor, request, reply) => {
      reply.header('cache-control', 'private, no-store');
      if (
        !request.localActor ||
        request.localActor.userId !== actor.subjectId ||
        request.localActor.tenantId !== actor.tenantId ||
        !options.mcpRegistry?.framework
      )
        return error(reply, 'personal_host_required', 403);
      const input = z
        .strictObject({
          framework: z.enum(mcpFrameworks),
          consent: z.literal(true),
          sync: z.literal(true).optional()
        })
        .safeParse(request.body);
      if (!input.success) return error(reply, 'framework_consent_required', 400);
      if (input.data.sync) {
        if (!options.mcpRegistry.syncFramework || actor.subjectKind !== 'user')
          return error(reply, 'personal_host_required', 403);
        await options.service.assertAction(actor, 'import');
        return options.mcpRegistry.syncFramework(
          request.localActor.ownerId,
          input.data.framework,
          async (registration) => (await registerMcp(actor, registration)).plugin.installationId
        );
      }
      try {
        return await options.mcpRegistry.framework(input.data.framework);
      } catch {
        return error(reply, 'framework_config_unreadable', 422);
      }
    })
  );
  app.get(
    '/api/v1/standard-plugins/mcp-registrations',
    handler(async (actor, request, reply) => {
      if (
        (request.query as { integration?: string }).integration === linKeeMemConnection.serverName
      ) {
        reply.header('Cache-Control', 'private, no-store');
        const rows = await options.service.listInstallations(actor, 'mcp-server');
        const connections: MemoryLibraryRegistration[] = rows.flatMap(
          ({ installation, revision }) =>
            ownedMemoryLibraryComponent(actor, { installation, revision })
              ? [
                  {
                    installationId: installation.id,
                    packageId: revision.packageId,
                    packageKey: revision.packageKey,
                    name:
                      revision.packageKey === linKeeMemConnection.serverName
                        ? localizedAssetField(
                            documentAssetLocalization(revision.originalManifest),
                            'name'
                          )
                        : String(revision.originalManifest.description ?? 'LinKeeMem'),
                    access: { sections: [], createExperience: false, saveSkill: false },
                    canBrowse: false,
                    status: installation.observedState
                  }
                ]
              : []
        );
        if (connections.some((row) => ['active', 'partially_active'].includes(row.status))) {
          const ready = await options.browsableMemoryLibraries?.(actor);
          for (const row of connections) {
            row.access = ready?.get(row.installationId) ?? row.access;
            row.canBrowse = row.access.sections.length > 0;
          }
        }
        return { connections };
      }
      await options.service.assertAction(actor, 'import');
      return { stdioPrograms: options.customMcpPrograms?.() ?? [] };
    })
  );
  app.post(
    '/api/v1/standard-plugins/mcp-registrations',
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
      return registerMcp(actor, input, archiveOwner ?? undefined);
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
