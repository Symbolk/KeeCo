import type { ApplicationMcpRuntime } from './application-mcp-runtime.js';
import { applicationMcpConfigurationSchema, McpBoundaryError } from '@keeco/protocol-mcp';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isDeepStrictEqual } from 'node:util';
import { z, ZodError } from 'zod';
import {
  appConnectionBindingSchema,
  appNativeImportRequestSchema,
  applicationMcpEndpointSchema,
  appKeySchema,
  appEntityIdSchema,
  appOwnerSchema,
  appSessionSelectionSchema,
  appPackageUploadSchema,
  appInstallRequestSchema,
  appInstallationControlSchema,
  appJsonObjectSchema,
  type AppHostTarget,
  type AppOwner
} from '@keeco/contracts';
import {
  ApplicationError,
  importAgentPluginApplication,
  importSkillApplication,
  createMcpApplication,
  parseAppPackage,
  decodeAppPackageUpload,
  AppManifestError,
  AppPackageError,
  type ApplicationService
} from '@keeco/app-store';
import { sameOrigin } from './management-credentials.js';

const querySchema = z.strictObject({
  search: z.string().trim().max(200).optional(),
  tag: z.string().trim().min(1).max(80).optional(),
  category: z.string().trim().min(1).max(160).optional()
});
const idParams = z.strictObject({ appId: appEntityIdSchema });
const installationParams = z.strictObject({ installationId: appEntityIdSchema });

/** Authentication facts are installed by the host/session middleware, never headers or JSON. */
export function applicationPrincipal(request: FastifyRequest): AppOwner | null {
  if (request.localActor) return { kind: 'local-owner', id: request.localActor.ownerId };
  const accountId =
    request.accountPrincipal?.authentication.accountId ?? request.sessionPrincipal?.accountId;
  return accountId ? { kind: 'account', id: accountId } : null;
}

/** The standard application API exposes only AppItem/AppVersion/AppDefinition.
 * It does not read, accept or redirect to a retired application endpoint. */
export function registerApplicationRoutes(
  app: FastifyInstance,
  options: {
    service: () => ApplicationService | undefined;
    inspectDefinition?: (
      definition: import('@keeco/contracts').AppDefinition,
      owner: AppOwner
    ) => Promise<void>;
    mcp?: () => ApplicationMcpRuntime | undefined;
    prepareConnections?: (owner: AppOwner, installationId: string) => Promise<void>;
    publish?: (
      service: ApplicationService,
      owner: AppOwner,
      appId: string,
      versionId: string,
      expectedRevision: number
    ) => Promise<unknown>;
    target?: (owner: AppOwner) => Promise<AppHostTarget | null>;
    /** Host execution readiness, separate from manifest and component discovery. */
    sessionCapabilities?: (
      owner: AppOwner,
      capabilities: Awaited<ReturnType<ApplicationService['capabilities']>>
    ) => Promise<Awaited<ReturnType<ApplicationService['capabilities']>>>;
    principal?: (request: FastifyRequest) => AppOwner | null | Promise<AppOwner | null>;
  }
) {
  const route = (
    method: 'GET' | 'POST',
    path: string,
    run: (
      service: ApplicationService,
      owner: AppOwner,
      request: FastifyRequest
    ) => Promise<unknown>,
    status = 200
  ) => {
    app.route({
      method,
      url: `/api/v1/applications${path}`,
      ...(method === 'POST' &&
      (path === '' ||
        path === '/:appId/versions' ||
        path === '/imports/agent-plugins' ||
        path === '/imports/skill' ||
        path === '/installations/package' ||
        path === '/packages/inspect')
        ? { bodyLimit: 96 * 1024 * 1024 }
        : {}),
      handler: async (request, reply) => {
        try {
          const owner = await (options.principal ?? applicationPrincipal)(request);
          if (!owner || !appOwnerSchema.safeParse(owner).success || owner.kind === 'enterprise')
            return reply.code(401).send({ error: { code: 'app_unauthenticated' } });
          if (method === 'POST' && owner.kind === 'account' && !sameOrigin(request))
            throw new ApplicationError('app_forbidden');
          const service = options.service();
          if (!service) throw new ApplicationError('app_unavailable');
          const result = await run(service, owner, request);
          return reply.code(status).send(result);
        } catch (error) {
          if (error instanceof AppManifestError)
            return reply.code(400).send({ error: { code: error.code, issues: error.issues } });
          if (error instanceof AppPackageError)
            return reply.code(400).send({
              error: {
                code: error.code,
                issues: [{ path: [error.path], message: error.message }]
              }
            });
          const code =
            error instanceof ZodError
              ? 'app_invalid'
              : error instanceof ApplicationError
                ? error.code
                : error instanceof McpBoundaryError && error.code === 'approval_conflict'
                  ? 'app_conflict'
                  : 'app_unavailable';
          const statusCode =
            code === 'app_invalid'
              ? 400
              : code === 'app_not_found'
                ? 404
                : code === 'app_forbidden'
                  ? 403
                  : code === 'app_unavailable'
                    ? 503
                    : 409;
          return reply.code(statusCode).send({ error: { code } });
        }
      }
    });
  };
  route('GET', '', (service, owner, request) =>
    service.browse(owner, querySchema.parse(request.query))
  );
  route('POST', '/imports/agent-plugins', (_service, _owner, request) => {
    z.strictObject({}).parse(request.query);
    const input = appNativeImportRequestSchema.parse(request.body);
    return Promise.resolve(importAgentPluginApplication(input.package, input));
  });
  route('POST', '/imports/skill', async (_service, _owner, request) => {
    z.strictObject({}).parse(request.query);
    const input = z
      .strictObject({ package: appPackageUploadSchema, version: z.string().min(1).max(80) })
      .parse(request.body);
    return importSkillApplication(input.package, input.version);
  });
  route('POST', '/imports/mcp', async (_service, _owner, request) => {
    z.strictObject({}).parse(request.query);
    const input = z.strictObject({ name: z.string().trim().min(1).max(160) }).parse(request.body);
    return createMcpApplication(input.name);
  });
  route('GET', '/contributions', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.contributions(owner);
  });
  route('POST', '/packages/inspect', async (_service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const parsed = parseAppPackage(
      decodeAppPackageUpload(appPackageUploadSchema.parse(request.body))
    );
    await options.inspectDefinition?.(parsed.definition, owner);
    return parsed.definition;
  });
  route('GET', '/installations/:installationId/detail', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.installationDetail(
      owner,
      installationParams.parse(request.params).installationId
    );
  });
  route('GET', '/installations', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.installations.list(owner);
  });
  route(
    'POST',
    '/installations/package',
    async (service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const input = z
        .strictObject({
          package: appPackageUploadSchema,
          requestKey: appKeySchema,
          configuration: appJsonObjectSchema
        })
        .parse(request.body);
      const target = await options.target?.(owner);
      if (!target || !options.publish) throw new ApplicationError('app_unavailable');
      const { app: item, version } = await service.importPersonalPackage(owner, input.package);
      // Reuse the host's admission checks. This registers an owner-private release,
      // never a community contribution and never a connection or invocation grant.
      if (item.publication.versionId !== version.id)
        await options.publish(service, owner, item.id, version.id, item.publication.revision);
      const existing = (await service.installations.list(owner)).find(
        (record) =>
          record.appId === item.id &&
          record.requestedVersionId === version.id &&
          record.target.hostId === target.hostId &&
          record.target.kind === target.kind &&
          record.target.host === target.host &&
          !['uninstalled', 'uninstalling'].includes(record.desiredState)
      );
      if (existing && !isDeepStrictEqual(existing.configuration, input.configuration))
        throw new ApplicationError('app_conflict');
      const installation =
        existing ??
        (await service.requestInstallation(owner, target, {
          appId: item.id,
          versionId: version.id,
          requestKey: input.requestKey,
          configuration: input.configuration
        }));
      return service.installationDetail(owner, installation.id);
    },
    202
  );
  route(
    'POST',
    '/installations',
    async (service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const input = appInstallRequestSchema.parse(request.body);
      const target = await options.target?.(owner);
      if (!target) throw new ApplicationError('app_unavailable');
      return service.requestInstallation(owner, target, input);
    },
    202
  );
  route('GET', '/installations/:installationId', async (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const record = await service.installations.get(
      owner,
      installationParams.parse(request.params).installationId
    );
    if (!record) throw new ApplicationError('app_not_found');
    return record;
  });
  route('GET', '/installations/:installationId/capabilities', async (service, owner, request) => {
    const { usage } = z
      .strictObject({ usage: z.enum(['all', 'session']).default('all') })
      .parse(request.query);
    const capabilities = await service.capabilities(
      owner,
      installationParams.parse(request.params).installationId,
      usage
    );
    return usage === 'session' && options.sessionCapabilities
      ? options.sessionCapabilities(owner, capabilities)
      : capabilities;
  });
  route('POST', '/session-selections/refresh', async (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const selection = await service.refreshSessionSelection(
      owner,
      appSessionSelectionSchema.parse(request.body)
    );
    if (options.sessionCapabilities) {
      const capabilities = await options.sessionCapabilities(
        owner,
        await service.capabilities(owner, selection.installationId, 'session')
      );
      if (
        selection.capabilityIds.some(
          (id) =>
            !capabilities.some(
              (capability) =>
                capability.id === id &&
                capability.installationRevisionId === selection.revisionId &&
                ['available', 'authorization-required'].includes(capability.availability.state)
            )
        )
      )
        throw new ApplicationError('app_unavailable');
    }
    return selection;
  });
  route(
    'GET',
    '/installations/:installationId/permission-capabilities',
    async (service, owner, request) => {
      z.strictObject({}).parse(request.query);
      return service.permissionCapabilities(
        owner,
        installationParams.parse(request.params).installationId
      );
    }
  );
  route('GET', '/installations/:installationId/versions', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.installationVersions(
      owner,
      installationParams.parse(request.params).installationId
    );
  });
  route('POST', '/installations/:installationId/version', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const body = z
      .strictObject({
        expectedRevision: z.number().int().positive(),
        versionId: z.uuid(),
        configuration: appJsonObjectSchema
      })
      .parse(request.body);
    return service.changeInstallationVersion(
      owner,
      installationParams.parse(request.params).installationId,
      body.expectedRevision,
      body.versionId,
      body.configuration
    );
  });
  route('POST', '/installations/:installationId/control', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.controlInstallation(
      owner,
      installationParams.parse(request.params).installationId,
      appInstallationControlSchema.parse(request.body)
    );
  });
  route('POST', '/installations/:installationId/configuration', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const input = z
      .strictObject({
        expectedRevision: z.number().int().positive(),
        configuration: appJsonObjectSchema
      })
      .parse(request.body);
    return service.configureInstallation(
      owner,
      installationParams.parse(request.params).installationId,
      input.expectedRevision,
      input.configuration
    );
  });
  route('GET', '/installations/:installationId/connections', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.connectionBindings(
      owner,
      installationParams.parse(request.params).installationId
    );
  });
  route('POST', '/installations/:installationId/connections', async (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const id = installationParams.parse(request.params).installationId;
    const input = appConnectionBindingSchema.parse(request.body);
    await options.prepareConnections?.(owner, id);
    return service.bindConnection(owner, id, input);
  });
  route('POST', '/installations/:installationId/connections/remove', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const input = z
      .strictObject({ key: appKeySchema, expectedRevision: z.number().int().positive() })
      .parse(request.body);
    return service.unbindConnection(
      owner,
      installationParams.parse(request.params).installationId,
      input.key,
      input.expectedRevision
    );
  });
  route('POST', '/installations/:installationId/retry', async (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const { expectedRevision } = z
      .strictObject({ expectedRevision: z.number().int().positive() })
      .parse(request.body);
    const id = installationParams.parse(request.params).installationId;
    const record = await service.installations.get(owner, id);
    if (!record) throw new ApplicationError('app_not_found');
    await options.prepareConnections?.(owner, id);
    if (record.controlRevision !== expectedRevision || record.desiredState !== 'enabled')
      throw new ApplicationError('app_conflict');
    return service.reconcileInstallation(owner, id);
  });
  const mcpParams = z.strictObject({
    installationId: appEntityIdSchema,
    componentKey: appKeySchema
  });
  const mcp = () => {
    const runtime = options.mcp?.();
    if (!runtime) throw new ApplicationError('app_unavailable');
    return runtime;
  };
  route(
    'GET',
    '/installations/:installationId/mcp/:componentKey/options',
    (_service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const params = mcpParams.parse(request.params);
      return mcp().connectionOptions(owner, params.installationId, params.componentKey);
    }
  );
  route(
    'POST',
    '/installations/:installationId/mcp/:componentKey/inspect',
    (_service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const params = mcpParams.parse(request.params);
      const input = z
        .strictObject({
          url: applicationMcpEndpointSchema,
          expectedInstallationRevision: z.number().int().positive()
        })
        .parse(request.body);
      return mcp().inspectEndpoint(owner, params.installationId, params.componentKey, input);
    }
  );
  route(
    'GET',
    '/installations/:installationId/mcp/:componentKey/tools',
    (_service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const params = mcpParams.parse(request.params);
      return mcp().toolCatalog(owner, params.installationId, params.componentKey);
    }
  );
  route(
    'POST',
    '/installations/:installationId/mcp/:componentKey/tools',
    (_service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const params = mcpParams.parse(request.params);
      const input = applicationMcpConfigurationSchema
        .pick({ expectedInstallationRevision: true, expectedRevision: true, tools: true })
        .parse(request.body);
      if (input.expectedRevision === null) throw new ApplicationError('app_invalid');
      return mcp().selectTools(
        owner,
        params.installationId,
        params.componentKey,
        input.expectedInstallationRevision,
        input.expectedRevision,
        input.tools
      );
    }
  );
  route('GET', '/installations/:installationId/mcp/:componentKey', (_service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const params = mcpParams.parse(request.params);
    return mcp().configuration(owner, params.installationId, params.componentKey);
  });
  route('POST', '/installations/:installationId/mcp/:componentKey', (_service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const params = mcpParams.parse(request.params);
    return mcp().configure(
      owner,
      params.installationId,
      params.componentKey,
      applicationMcpConfigurationSchema.parse(request.body)
    );
  });
  route(
    'POST',
    '/installations/:installationId/mcp/:componentKey/revoke',
    (_service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const params = mcpParams.parse(request.params);
      const input = z
        .strictObject({ expectedRevision: z.number().int().positive() })
        .parse(request.body);
      return mcp().revoke(
        owner,
        params.installationId,
        params.componentKey,
        input.expectedRevision
      );
    }
  );
  route('POST', '/:appId/publish', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    const { versionId, expectedRevision } = z
      .strictObject({
        versionId: appEntityIdSchema,
        expectedRevision: z.number().int().nonnegative()
      })
      .parse(request.body);
    if (!options.publish) throw new ApplicationError('app_unavailable');
    return options.publish(
      service,
      owner,
      idParams.parse(request.params).appId,
      versionId,
      expectedRevision
    );
  });
  route('POST', '/initialize', (service, owner, request) => {
    z.strictObject({}).parse(request.body ?? {});
    z.strictObject({}).parse(request.query);
    return service.initialize(owner);
  });
  route('GET', '/:appId', (service, owner, request) => {
    z.strictObject({}).parse(request.query);
    return service.detail(owner, idParams.parse(request.params).appId);
  });
  route(
    'POST',
    '',
    (service, owner, request) => {
      z.strictObject({}).parse(request.query);
      const input = z
        .strictObject({ package: appPackageUploadSchema, visibility: z.enum(['owner', 'public']) })
        .parse(request.body);
      return service.create(owner, input.package, input.visibility);
    },
    201
  );
  route(
    'POST',
    '/:appId/versions',
    (service, owner, request) => {
      z.strictObject({}).parse(request.query);
      return service.appendVersion(
        owner,
        idParams.parse(request.params).appId,
        appPackageUploadSchema.parse(request.body)
      );
    },
    201
  );
}
