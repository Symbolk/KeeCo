import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import type { SqliteDatabase } from '@keeco/storage';
import type { ArtifactService } from '@keeco/artifacts';
import type { SecretsBox } from '@keeco/secrets';
import type { AppConfig } from '@keeco/config';
import type { StandardPluginService } from '@keeco/plugin-platform';
import { createPluginTarget } from '@keeco/agent-runtime';
import {
  InstalledMcpOwner,
  SqliteInstalledMcpStore,
  SqliteMcpIntentStore,
  SqliteMcpInputDecisionStore,
  createMcpPluginExecutorResolver,
  createStandardStdioHost,
  mcpRuntimeCapabilityStatement
} from '@keeco/protocol-mcp';
import { startMcpDshToolSync, type NativeRunResolver } from '@keeco/execution-plane';
import { McpInputDecisionRegistry, registerMcpAdminRoutes } from './mcp-admin.js';
import { registerPluginMarketCatalog } from './plugin-market-catalog.js';
import { registerPluginMarketLifecycle } from './plugin-market-lifecycle.js';
import { SqliteStandardMarketStore } from './standard-market-store.js';
import { StandardMcpSession } from './standard-mcp-session.js';
import type { CordisCatalogReader } from './cordis-plugin-views.js';

/** SQLite supplies durability and trusted identity; the lifecycle, MCP owner,
 * API routes, execution target and tool bridge are the shared implementations. */
export async function openLocalStandardPlugins(options: {
  app: FastifyInstance;
  database: SqliteDatabase;
  artifacts: ArtifactService;
  config: AppConfig;
  secrets(): Promise<SecretsBox>;
  authorize(actor: { tenantId: string; userId: string }): Promise<boolean>;
  commandReady?(id: string): boolean;
  skillReady?(tenantId: string, revisionId: string): Promise<boolean>;
  runFor: NativeRunResolver;
  register: Parameters<typeof startMcpDshToolSync>[0]['register'];
}) {
  const { app, database, config } = options;
  if (!config.personal) throw new Error('Personal plugin data root required');
  const store = await SqliteInstalledMcpStore.open(database);
  const intents = await SqliteMcpIntentStore.open(database);
  const decisions = new McpInputDecisionRegistry(
    64,
    await SqliteMcpInputDecisionStore.open(database)
  );
  let box = await options.secrets();
  let service: StandardPluginService | undefined;
  const requireService = () => {
    if (!service) throw new Error('Standard plugin service unavailable');
    return service;
  };
  let sync: ReturnType<typeof startMcpDshToolSync> | undefined;
  const processHost = createStandardStdioHost({
    root: join(config.personal.dataRoot, 'plugin-runtime'),
    artifacts: options.artifacts,
    executables: {
      node: { entry: process.execPath },
      ...Object.fromEntries(
        (config.mcp?.executables ?? []).map((e) => [e.id, { entry: e.entry, args: e.args }])
      )
    }
  });
  const owner = new InstalledMcpOwner({
    store,
    intents,
    artifacts: options.artifacts,
    secrets: {
      encrypt: (...args) => box.encrypt(...args),
      decrypt: (...args) => box.decrypt(...args)
    },
    platform: {
      inspect: (...args) => requireService().inspect(...args),
      authorizeComponent: (...args) => requireService().authorizeComponent(...args)
    },
    policy: {
      activationPrincipal: async (context) => ({
        tenantId: context.actor.tenantId,
        workspaceId: config.runtime.workspaceId,
        subjectId: context.actor.subjectId,
        subjectKind: context.actor.subjectKind,
        source: 'trusted-local'
      }),
      authorize: async ({ principal }) => {
        if (
          principal.subjectKind !== 'user' ||
          principal.workspaceId !== config.runtime.workspaceId ||
          !(await options.authorize({ tenantId: principal.tenantId, userId: principal.subjectId }))
        )
          return false;
        box = await options.secrets();
        return true;
      }
    },
    decisions,
    host: processHost,
    standardStdio: processHost,
    onCatalogChange: () => sync?.resync(),
    onOwnerDiagnostic: (event) =>
      app.log.warn({ bindingId: event.bindingId, name: event.name }, 'MCP owner diagnostic')
  });
  const target = createPluginTarget([], 'standard-mcp', [createMcpPluginExecutorResolver(owner)]);
  app.addHook('onClose', async () => {
    sync?.stop();
    try {
      await owner.close();
    } finally {
      await decisions.close();
    }
  });
  let session: StandardMcpSession | undefined;
  return {
    owner,
    store,
    intents,
    target,
    get session() {
      return session;
    },
    setService(current: StandardPluginService) {
      service = current;
      session = new StandardMcpSession(current, owner, store, target, config.runtime.workspaceId);
    },
    async mount(catalog: CordisCatalogReader) {
      const standard = requireService();
      const management = await SqliteStandardMarketStore.open(database, standard);
      const resolveActor = (
        request: Parameters<
          NonNullable<Parameters<typeof registerPluginMarketCatalog>[1]['resolveActor']>
        >[0]
      ) => request.localActor ?? null;
      const authorize = async (actor: { tenantId: string; userId: string }, permission: string) =>
        [
          'workspace.access',
          'agent.manage',
          'plugin.read',
          'plugin.manage',
          'plugin.import',
          'plugin.recover'
        ].includes(permission) && (await options.authorize(actor));
      const common = {
        management,
        standard,
        resolveActor,
        authorize,
        cordis: async (actor: { tenantId: string; userId: string }) =>
          (await catalog(actor)).filter((d) => d.product.sourceNamespace !== 'agent-plugins')
      };
      registerPluginMarketCatalog(app, common);
      registerPluginMarketLifecycle(app, {
        ...common,
        ...(options.skillReady ? { isSkillReady: options.skillReady } : {}),
        isOwnedReady: (id) => owner.isOwnedReady(id) || Boolean(options.commandReady?.(id))
      });
      registerMcpAdminRoutes(app, {
        owner,
        store,
        decisions,
        workspaceId: config.runtime.workspaceId,
        resolveActor,
        hasPermission: (actor) => options.authorize(actor),
        capabilities: mcpRuntimeCapabilityStatement
      });
      sync = startMcpDshToolSync({
        owner,
        runFor: options.runFor,
        register: options.register,
        onError: (error) => app.log.warn({ err: error }, 'MCP tool projection refresh failed')
      });
      await owner.resumeRecoverable();
      await standard.reconcileTransitions();
    }
  };
}
