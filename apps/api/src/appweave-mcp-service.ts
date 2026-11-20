import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import type { AppConfig } from '@keeco/config';
import type { StandardActor, StandardPluginService } from '@keeco/plugin-platform';
import type { AppweaveServerStatus } from './standard-plugin-import.js';
import {
  appweaveToolchainAcquiring,
  ensureAppWeaveMcpToolchain
} from './appweave-mcp-toolchain.js';
import {
  appWeaveEngineServices,
  createAppWeaveEngineSupervisor,
  defaultAppWeaveEnginePorts,
  type AppWeaveEngineSupervisor
} from './appweave-mcp-engines.js';
import type { openLocalStandardPlugins } from './local-standard-plugins.js';

/**
 * Embedded AppWeave MCP edition service (LinKeeMem posture, supervised-child
 * reality): the builtin install route acquires the pinned engine stack,
 * starts the supervised engines, approves the stdio MCP connection on the
 * user's behalf (the install click is the consent — same posture as the
 * memory connector's connectMemory) and drives the installation to active.
 * `config.appweaveMcp` remains the operator-vouched dev escape hatch: when a
 * repoRoot is configured, acquisition is skipped entirely.
 */

export function appweaveMcpLayout(config: AppConfig): {
  readonly repoRoot: string;
  readonly workspaceRoot: string;
} {
  const override = config.appweaveMcp;
  const base = config.personal?.dataRoot;
  return {
    repoRoot: override?.repoRoot ?? (base ? join(base, 'appweave-mcp', 'engine-stack') : ''),
    workspaceRoot: override?.workspaceRoot ?? (base ? join(base, 'appweave-mcp', 'workspace') : '')
  };
}

export function createAppweaveMcpService(options: {
  readonly config: AppConfig;
  readonly app: FastifyInstance;
  readonly localMcp: () => Awaited<ReturnType<typeof openLocalStandardPlugins>> | undefined;
  readonly service: () => StandardPluginService;
}) {
  const { config } = options;
  const layout = appweaveMcpLayout(config);
  if (!layout.repoRoot) throw new Error('appweave_mcp_data_root_required');
  const supervisor: AppWeaveEngineSupervisor = createAppWeaveEngineSupervisor({
    repoRoot: layout.repoRoot,
    workspaceRoot: layout.workspaceRoot,
    services: appWeaveEngineServices({
      tracer: config.appweaveMcp?.ports?.tracer ?? defaultAppWeaveEnginePorts.tracer,
      contextModel:
        config.appweaveMcp?.ports?.contextModel ?? defaultAppWeaveEnginePorts.contextModel,
      tracerDb: config.appweaveMcp?.ports?.tracerDb ?? defaultAppWeaveEnginePorts.tracerDb,
      orchestrator:
        config.appweaveMcp?.ports?.orchestrator ?? defaultAppWeaveEnginePorts.orchestrator
    }),
    ...(config.appweaveMcp?.startTimeoutMs !== undefined
      ? { startTimeoutMs: config.appweaveMcp.startTimeoutMs }
      : {}),
    onDiagnostic: (event) =>
      options.app.log.warn(
        { name: event.name, detail: event.message },
        'AppWeave engine supervisor'
      )
  });
  const principalOf = (actor: StandardActor) => ({
    tenantId: actor.tenantId,
    workspaceId: config.runtime.workspaceId,
    subjectId: actor.subjectId,
    subjectKind: actor.subjectKind,
    source: 'trusted-local' as const
  });
  const requireLocalMcp = (): Awaited<ReturnType<typeof openLocalStandardPlugins>> => {
    const current = options.localMcp();
    if (!current) throw new Error('appweave_mcp_host_unavailable');
    return current;
  };

  /** Approve the stdio connection (sealed APPWEAVE_REPO, legacy profile) and
   *  drive the installation to active. Mirrors connectMemory transitions. */
  async function connectAppweave(actor: StandardActor, installationId: string): Promise<void> {
    const localMcp = requireLocalMcp();
    const service = options.service();
    const snapshot = await service.inspect(actor, installationId);
    const previous = await localMcp.store.transact(actor.tenantId, (state) =>
      state.approvals.find(
        (row) =>
          row.installationId === installationId &&
          row.componentId === 'mcp:service' &&
          row.packageDigest === snapshot.revision.digest &&
          row.principal.subjectId === actor.subjectId &&
          row.principal.subjectKind === actor.subjectKind &&
          row.principal.workspaceId === config.runtime.workspaceId
      )
    );
    await localMcp.owner.approve({
      principal: principalOf(actor),
      installationId,
      componentId: 'mcp:service',
      packageDigest: snapshot.revision.digest,
      expectedRevision: previous?.revision ?? null,
      url: '',
      addresses: [],
      allowPrivateNetwork: false,
      // The facade speaks MCP 2025-06-18; the default KeeCo profile pins a
      // newer protocol revision and would refuse the handshake.
      profile: '2025-06-18',
      headers: {},
      environment: {
        APPWEAVE_REPO: layout.workspaceRoot,
        APPWEAVE_TRACER_URL: `http://127.0.0.1:${config.appweaveMcp?.ports?.tracer ?? defaultAppWeaveEnginePorts.tracer}`,
        APPWEAVE_CONTEXT_MODEL_URL: `http://127.0.0.1:${config.appweaveMcp?.ports?.contextModel ?? defaultAppWeaveEnginePorts.contextModel}`,
        APPWEAVE_TRACER_DB_URL: `http://127.0.0.1:${config.appweaveMcp?.ports?.tracerDb ?? defaultAppWeaveEnginePorts.tracerDb}`,
        APPWEAVE_ORCHESTRATOR_URL: `http://127.0.0.1:${config.appweaveMcp?.ports?.orchestrator ?? defaultAppWeaveEnginePorts.orchestrator}`
      }
    });
    const principal = principalOf(actor);
    const bound = await localMcp.owner.availableComponents(principal);
    if (bound.some((row) => row.installationId === installationId)) return;
    // Approval withdrawal may have changed the acquisition/control state.
    // Continue from the live installation, not the pre-approval snapshot.
    let current = (await service.inspect(actor, installationId)).installation;
    if (current.observedState === 'failed')
      current = await service.recover(actor, installationId, current.controlVersion);
    if (['active', 'partially_active'].includes(current.observedState))
      current = await service.disable(actor, installationId, current.controlVersion);
    if (current.observedState === 'installed_disabled')
      await service.enable(actor, installationId, current.controlVersion);
  }

  const server = {
    async start(actor: StandardActor, installationId: string): Promise<void> {
      if (!config.appweaveMcp?.repoRoot)
        await ensureAppWeaveMcpToolchain({
          root: layout.repoRoot,
          onDiagnostic: (event) =>
            options.app.log.info({ name: event.name, detail: event.message }, 'AppWeave toolchain')
        }).catch((cause: unknown) => {
          throw new Error(`appweave_mcp_toolchain_failed: ${String(cause)}`);
        });
      await supervisor.start();
      await connectAppweave(actor, installationId);
    },
    async status(actor: StandardActor): Promise<AppweaveServerStatus> {
      const engines = supervisor.status();
      let connection: AppweaveServerStatus['connection'];
      try {
        const localMcp = requireLocalMcp();
        const rows = await options.service().listInstallations(actor, 'mcp-server');
        const installed = rows.find(
          (row) =>
            row.revision.packageKey === 'appweave-mcp' &&
            row.installation.observedState !== 'tombstoned'
        );
        if (installed)
          connection = await localMcp.store.transact(actor.tenantId, (state) => {
            const approval = state.approvals.find(
              (row) =>
                row.installationId === installed.installation.id &&
                row.componentId === 'mcp:service' &&
                row.packageDigest === installed.revision.digest &&
                row.status === 'approved'
            );
            const binding = approval
              ? state.bindings.find(
                  (item) =>
                    item.approvalId === approval.id &&
                    item.approvalRevision === approval.revision &&
                    item.state === 'ready'
                )
              : undefined;
            return {
              installationId: installed.installation.id,
              tools: binding?.tools.length ?? 0
            };
          });
      } catch {
        // Status is an observation; an unreadable store answers without it.
      }
      const states = Object.values(engines);
      // While the pinned stack is being acquired the engines map is empty;
      // surface an explicit acquiring state instead of "stopped".
      if (
        states.length === 0 &&
        !config.appweaveMcp?.repoRoot &&
        appweaveToolchainAcquiring(layout.repoRoot)
      )
        return { state: 'starting', reason: 'toolchain', engines, workspace: layout.workspaceRoot };
      const anyRefused = states.includes('refused');
      const anyFailed = states.includes('failed');
      const allHealthy = states.length > 0 && states.every((value) => value === 'healthy');
      const state: AppweaveServerStatus['state'] = anyRefused
        ? 'failed'
        : anyFailed
          ? 'failed'
          : allHealthy
            ? connection && connection.tools > 0
              ? 'running'
              : 'starting'
            : states.includes('starting')
              ? 'starting'
              : 'stopped';
      return {
        state,
        ...(state === 'failed'
          ? { reason: anyRefused ? ('port' as const) : ('engine' as const) }
          : allHealthy && (!connection || connection.tools === 0)
            ? { reason: 'connection' as const }
            : {}),
        engines,
        workspace: layout.workspaceRoot,
        ...(connection ? { connection } : {})
      };
    }
  };
  return {
    supervisor,
    server,
    /** Boot/config entry: engines only; the connection restores with the
     *  installation's durable desired state. */
    async startEngines(): Promise<void> {
      if (!config.appweaveMcp?.repoRoot)
        await ensureAppWeaveMcpToolchain({
          root: layout.repoRoot,
          onDiagnostic: (event) =>
            options.app.log.info({ name: event.name, detail: event.message }, 'AppWeave toolchain')
        }).catch((cause: unknown) => {
          options.app.log.warn({ err: cause }, 'AppWeave toolchain acquisition failed');
        });
      await supervisor.start();
    },
    async stop(): Promise<void> {
      await supervisor.stop().catch((error: unknown) => {
        options.app.log.warn({ err: error }, 'AppWeave engine shutdown failed');
      });
    }
  };
}

export type AppweaveMcpService = ReturnType<typeof createAppweaveMcpService>;
