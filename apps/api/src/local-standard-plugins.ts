import { mcpProfiles } from '@keeco/contracts';
import { createPluginTarget } from '@keeco/agent-runtime';
import type { ArtifactService } from '@keeco/artifacts';
import type { AppConfig } from '@keeco/config';
import { startMcpDshToolSync, type NativeRunResolver } from '@keeco/execution-plane';
import {
  SqliteStandardPluginStore,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import {
  InstalledMcpOwner,
  SqliteInstalledMcpStore,
  SqliteMcpInputDecisionStore,
  SqliteMcpIntentStore,
  createMcpPluginExecutorResolver,
  createStandardStdioHost,
  mcpRuntimeCapabilityStatement
} from '@keeco/protocol-mcp';
import type { SecretsBox } from '@keeco/secrets';
import type { SqliteDatabase } from '@keeco/storage';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerAgentPluginRoutes } from './agent-plugins.js';
import type { CordisCatalogReader } from './cordis-plugin-views.js';
import { McpInputDecisionRegistry, registerMcpAdminRoutes } from './mcp-admin.js';
import { StandardMcpPluginCatalog } from './standard-mcp-catalog.js';
import { StandardMcpSession } from './standard-mcp-session.js';
import { registerMemoryLibraryContent } from './memory-library-content.js';
import { openExperienceIds } from './memory-library-experience-ids.js';
import { ownedMemoryLibraryComponent } from './memory-library-tools.js';
import { localPluginOwner } from './local-plugin-owner.js';

/** SQLite supplies durability and trusted identity; the lifecycle, MCP owner,
 * API routes, execution target and tool bridge are the shared implementations. */
export async function openLocalStandardPlugins(options: {
  app: FastifyInstance;
  database: SqliteDatabase;
  artifacts: ArtifactService;
  config: AppConfig;
  secrets(): Promise<SecretsBox>;
  authorize(actor: { tenantId: string; userId: string }): Promise<boolean>;
  resolveHttpEndpoint?: NonNullable<
    import('@keeco/protocol-mcp').InstalledMcpOptions['resolveHttpPeer']
  >;
  commandReady?(id: string): boolean;
  skillReady?(tenantId: string, revisionId: string): Promise<boolean>;
  runFor: NativeRunResolver;
  writeMedia?: Parameters<typeof startMcpDshToolSync>[0]['writeMedia'];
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
  // The appweave-mcp stdio facade is always registrable: the embedded toolchain
  // materializes it under the data root, and config.appweaveMcp.repoRoot is the
  // operator-vouched override. A manual mcp.executables entry with the same id
  // is an ambiguity the operator must resolve, never a silent override.
  if (config.appweaveMcp && (config.mcp?.executables ?? []).some((e) => e.id === 'appweave-mcp'))
    throw new Error('appweave-mcp is registered by both mcp.executables and appweaveMcp');
  const appweaveRepoRoot = config.appweaveMcp?.repoRoot;
  const appweaveMcpEntry = join(
    appweaveRepoRoot ?? join(config.personal.dataRoot, 'appweave-mcp', 'engine-stack'),
    'appweave-mcp',
    'dist',
    'mcp.js'
  );
  const processHost = createStandardStdioHost({
    root: join(config.personal.dataRoot, 'plugin-runtime'),
    artifacts: options.artifacts,
    executables: {
      node: { entry: process.execPath },
      'appweave-mcp': {
        entry: process.execPath,
        args: [
          fileURLToPath(new URL('../dist/appweave-mcp-adapter.js', import.meta.url)),
          appweaveMcpEntry
        ]
      },
      ...Object.fromEntries(
        (config.mcp?.executables ?? []).map((e) => [e.id, { entry: e.entry, args: e.args }])
      )
    }
  });
  const owner = new InstalledMcpOwner({
    holdSession: (packageKey) => packageKey === 'appweave-mcp',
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
    ...(options.resolveHttpEndpoint ? { resolveHttpPeer: options.resolveHttpEndpoint } : {}),
    standardStdio: processHost,
    onCatalogChange: () => sync?.resync(),
    onOwnerDiagnostic: (event) =>
      app.log.warn({ bindingId: event.bindingId, name: event.name }, 'MCP owner diagnostic')
  });
  const target = createPluginTarget([], 'standard-mcp', [createMcpPluginExecutorResolver(owner)]);
  const catalog = new StandardMcpPluginCatalog({
    standard: await SqliteStandardPluginStore.open(database, (tenantId) =>
      localPluginOwner(database, tenantId)
    ),
    installed: store,
    isOwnedReady: (id) => owner.isOwnedReady(id)
  });
  app.addHook('onClose', async () => {
    sync?.stop();
    try {
      await owner.close();
    } finally {
      await decisions.close();
    }
  });
  let session: StandardMcpSession | undefined;
  const memoryApproval = (actor: StandardActor, id: string, digest: string) =>
    store.transact(actor.tenantId, (state) => {
      const grant = state.approvals.find(
        (row) =>
          row.installationId === id &&
          row.componentId === 'mcp:linkeemem' &&
          row.principal.subjectId === actor.subjectId &&
          row.principal.subjectKind === actor.subjectKind &&
          row.principal.workspaceId === config.runtime.workspaceId &&
          row.packageDigest === digest
      );
      return grant && { status: grant.status, url: grant.url };
    });
  return {
    owner,
    async existingMemoryClient(actor: StandardActor, coreId: string, url: string) {
      const rows = await requireService().listInstallations(actor, 'mcp-server');
      const candidates = rows.filter((row) => {
        const config = ownedMemoryLibraryComponent(actor, row)?.descriptor.config;
        return (
          row.installation.id === coreId ||
          (config && typeof config === 'object' && 'url' in config && config.url === url)
        );
      });
      return store.transact(actor.tenantId, (state) => {
        const bound = candidates.filter(({ installation, revision }) =>
          state.approvals.some(
            (approval) =>
              approval.installationId === installation.id &&
              approval.componentId === 'mcp:linkeemem' &&
              approval.packageDigest === revision.digest &&
              approval.principal.subjectKind === actor.subjectKind &&
              approval.principal.subjectId === actor.subjectId &&
              approval.principal.workspaceId === config.runtime.workspaceId &&
              (installation.id === coreId || approval.url === url)
          )
        );
        if (bound.some((row) => row.installation.id === coreId)) return coreId;
        const legacy = bound[0] ?? candidates.find((row) => row.installation.id !== coreId);
        return legacy?.installation.id ?? coreId;
      });
    },
    async memoryConnectionIssue(actor: StandardActor, id: string, url: string) {
      const { installation, revision } = await requireService().inspect(actor, id);
      const grant = await memoryApproval(actor, id, revision.digest);
      if (!grant) return undefined;
      if (grant.status !== 'approved' || grant.url !== url) return 'authorization' as const;
      return installation.desiredState === 'enabled' || installation.observedState === 'failed'
        ? ('connection' as const)
        : undefined;
    },
    async connectMemory(
      actor: StandardActor,
      id: string,
      url: string,
      consent: boolean,
      protocolVersion?: string
    ) {
      const standard = requireService();
      const componentId = 'mcp:linkeemem';
      const snapshot = await standard.inspect(actor, id);
      const principal = {
        ...actor,
        workspaceId: config.runtime.workspaceId,
        source: 'trusted-local' as const
      };
      const grant = await memoryApproval(actor, id, snapshot.revision.digest);
      if (!grant && consent) {
        const address = new URL(url).hostname.replace(/^\[|\]$/g, '');
        const profile = mcpProfiles.find((version) => version === protocolVersion);
        await owner.approve({
          principal,
          installationId: id,
          componentId,
          packageDigest: snapshot.revision.digest,
          ...(profile ? { profile } : {}),
          expectedRevision: null,
          url,
          addresses: [address],
          allowPrivateNetwork: true,
          headers: {}
        });
      } else if (grant?.status !== 'approved' || grant.url !== url) return;
      const bound = await owner.availableComponents(principal);
      if (bound.some((row) => row.installationId === id && row.componentId === componentId)) return;
      let current = snapshot.installation;
      if (current.observedState === 'failed')
        current = await standard.recover(actor, id, current.controlVersion);
      if (['active', 'partially_active'].includes(current.observedState))
        current = await standard.disable(actor, id, current.controlVersion);
      if (current.observedState === 'installed_disabled')
        await standard.enable(actor, id, current.controlVersion);
    },
    // Expose operator-registered names only. The embedded appweave-mcp facade
    // is deliberately absent: its only entry point is the builtin offer.
    // Paths, default arguments and the internal Node host for bundled package
    // scripts stay in this process.
    customMcpPrograms: [
      ...new Set([...(config.mcp?.executables ?? []).map((row) => row.id)])
    ].filter((name) => name !== '.' && name !== '..' && !/[\s\\/:]/u.test(name)),
    store,
    intents,
    target,
    catalog,
    get session() {
      return session;
    },
    setService(current: StandardPluginService) {
      service = current;
      session = new StandardMcpSession(current, owner, store, target, config.runtime.workspaceId);
    },
    async mount(cordisCatalog: CordisCatalogReader) {
      const standard = requireService();
      const resolveActor = (request: FastifyRequest) => request.localActor ?? null;
      registerAgentPluginRoutes(app, {
        catalog,
        cordis: cordisCatalog,
        authorize: (actor) => options.authorize(actor),
        resolveActor: async (request) => {
          const actor = resolveActor(request);
          if (!actor || !(await options.authorize(actor)))
            throw Object.assign(new Error('authentication_required'), { statusCode: 401 });
          return { ...actor, admin: false };
        }
      });
      if (session)
        registerMemoryLibraryContent(
          app,
          session,
          async (request) => {
            const actor = resolveActor(request);
            return actor && (await options.authorize(actor))
              ? { tenantId: actor.tenantId, subjectId: actor.userId, subjectKind: 'user' }
              : null;
          },
          'trusted-local',
          await openExperienceIds(database)
        );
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
        ...(options.writeMedia ? { writeMedia: options.writeMedia } : {}),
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
