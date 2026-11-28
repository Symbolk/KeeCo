import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import type { SqliteDatabase } from '@keeco/storage';
import type { DiscoveredMcpService } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import type { RuntimePluginControls } from '../../../composition/control.js';
import { detectLocalLinkeeMem, isLocalLinkeeMem, type openLocalLinkeeMem } from './local-client.js';
import { isShippedLinkeeMemDigest } from './offer.js';
import {
  MemoryStartError,
  type MemoryStartActivity,
  type MemoryStartFailure,
  type MemoryStartStage,
  type MemoryServerStatus
} from '../public.js';

type Owner = { ownerId: string; tenantId: string; userId: string };
export interface MemoryServerHost {
  target: Awaited<ReturnType<typeof openLocalLinkeeMem>>;
  controls: Pick<RuntimePluginControls, 'view' | 'change'>;
  listener: {
    status(): { listening: boolean; failed: boolean; origin?: string };
    start(): Promise<unknown>;
    releaseMemoryListener(): Promise<unknown>;
    restoreMemoryGrants(): Promise<unknown>;
  };
  currentOwner(): Promise<Owner | null>;
  coordinate: SqliteDatabase['coordinate'];
  scan(force?: boolean): Promise<{
    listeners: (DiscoveredMcpService & { protocolVersion?: string })[];
    scanFailed: boolean;
  }>;
  existingClient(actor: StandardActor, id: string, url: string): Promise<string>;
  availableComponents(
    actor: StandardActor
  ): Promise<readonly { installationId: string; componentId: string }[] | undefined>;
  connectionIssue?(
    actor: StandardActor,
    id: string,
    url: string
  ): Promise<'connection' | 'authorization' | undefined>;
  connect(
    actor: StandardActor,
    id: string,
    url: string,
    consent: boolean,
    protocolVersion?: string
  ): Promise<unknown>;
  hosted?:
    | {
        start(
          actor: StandardActor,
          ownerId: string,
          onStage: (stage: MemoryStartStage) => void
        ): Promise<void>;
        origin(): string | undefined;
        status(
          actor: StandardActor
        ): Promise<{ libraryId: string; engineOrigin: string } | undefined>;
        stop(actor: StandardActor): Promise<void>;
      }
    | undefined;
  engineAvailable(): boolean;
  /** A rollback after a failed start, or the restore at boot, did not converge. */
  restoreFailed(error: unknown, step: 'resume' | 'restore' | 'rollback'): void;
}

const stageFailure: Record<MemoryStartStage, string> = {
  plugin: 'engine_unavailable',
  listener: 'listener_failed',
  environment: 'engine_failed',
  launch: 'engine_failed',
  register: 'register_failed',
  connect: 'connect_failed',
  enable: 'enable_failed'
};

/** Keeps where a start stopped and why. A cause from outside the start chain still carries its own code as the detail. */
function startFailure(error: unknown, stage: MemoryStartStage): MemoryStartFailure {
  const at = new Date().toISOString();
  if (error instanceof MemoryStartError)
    return {
      code: error.code,
      stage: error.stage,
      ...(error.detail ? { detail: error.detail } : {}),
      at
    };
  const { code, reason, message } = (error ?? {}) as Record<string, unknown>;
  const detail = [code, reason, message]
    .filter((value): value is string => typeof value === 'string' && !!value)
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(' ');
  return {
    code: stageFailure[stage],
    stage,
    ...(detail ? { detail: detail.slice(0, 200) } : {}),
    at
  };
}

/** The plugin coordinates its client/server mode; all host effects use injected, authorized ports. */
export function createMemoryServerHost(options: MemoryServerHost) {
  let resumeHosted: (() => Promise<void>) | undefined;
  let starting = false;
  // The latest server-mode start of this host process, in progress or finished.
  let activity: MemoryStartActivity | undefined;
  const stage = (name: MemoryStartStage) => {
    if (activity) activity.stage = name;
  };
  // The stage travels with a start in progress, and its cause with the state that start stopped at.
  const withActivity = (status: MemoryServerStatus): MemoryServerStatus =>
    status.state === 'starting' || activity?.failure
      ? { ...status, ...(activity ? { activity } : {}) }
      : status;
  async function startHosted(actor: StandardActor, ownerId: string) {
    starting = true;
    try {
      // The hosted engine always opens with its environment; its own reports follow.
      if (options.hosted) stage('environment');
      await options.hosted?.start(actor, ownerId, stage);
    } finally {
      starting = false;
    }
  }
  async function externalScan(force?: boolean) {
    const scan = await options.scan(force);
    const ours = [options.listener.status().origin, options.hosted?.origin()];
    return {
      ...scan,
      listeners: scan.listeners.filter((peer) => !ours.includes(URL.parse(peer.url)?.origin))
    };
  }
  async function localStatus(actor: StandardActor): Promise<MemoryServerStatus> {
    if (starting) return withActivity({ state: 'starting' });
    const engine = await options.controls.view('keeco.memory');
    const listener = options.listener.status();
    if (engine.status === 'failed') return withActivity({ state: 'failed', reason: 'engine' });
    if (!engine.available) return withActivity({ state: 'unavailable', reason: 'engine' });
    if (!engine.active || engine.status !== 'enabled')
      return withActivity({ state: 'stopped', reason: 'engine' });
    if (!listener.listening)
      return withActivity({
        state: listener.failed ? 'failed' : 'stopped',
        reason: 'listener'
      });
    if (resumeHosted) return withActivity({ state: 'starting' });
    const hosted = await options.hosted?.status(actor);
    if (options.hosted && !hosted) return withActivity({ state: 'failed', reason: 'engine' });
    // The engine reports its own origin under its own name: `origin` stays the address of the
    // listener, which is the one clients are given.
    return withActivity({
      state: 'running',
      ...('origin' in listener ? { origin: listener.origin } : {}),
      ...hosted
    });
  }
  async function ownerControl(actor: StandardActor) {
    const owner = await options.currentOwner();
    const allowed = async () => {
      const current = await options.currentOwner();
      return (
        !!owner &&
        current?.ownerId === owner.ownerId &&
        current.tenantId === actor.tenantId &&
        current.userId === actor.subjectId &&
        actor.subjectKind === 'user'
      );
    };
    if (!owner || !(await allowed()))
      throw new StandardPluginError('unauthorized', 'Host owner required');
    return { owner, allowed };
  }
  const server: {
    detect: () => ReturnType<typeof detectLocalLinkeeMem>;
    peers(): Promise<{ endpoint: string }[]>;
    stop(actor: StandardActor): Promise<void>;
    status(actor: StandardActor): Promise<MemoryServerStatus>;
    start(
      actor: StandardActor,
      installationId: string,
      endpoint?: string,
      mode?: 'server'
    ): Promise<void>;
  } = {
    detect: () => detectLocalLinkeeMem(externalScan),
    async peers() {
      const { listeners, scanFailed } = await externalScan(true);
      const origin = options.listener.status().origin;
      const peers = listeners
        .filter(isLocalLinkeeMem)
        .filter((row) => new URL(row.url).origin !== origin);
      if (!peers.length && scanFailed) throw new Error('linkeemem_discovery_unavailable');
      return peers.map(({ url }) => ({ endpoint: url }));
    },
    async stop(actor) {
      const { owner, allowed } = await ownerControl(actor);
      await options.coordinate('linkeemem-start', async () => {
        const engine = await options.controls.view('keeco.memory');
        if (engine.active || engine.status === 'enabled') {
          const result = await options.controls.change(
            'keeco.memory',
            engine.revision,
            false,
            newEntityId(),
            owner.ownerId,
            allowed
          );
          if (result.status !== 'disabled') throw new Error('memory_engine_unavailable');
        }
        await options.hosted?.stop(actor);
        await options.target?.setServing(actor, false);
        await options.listener.releaseMemoryListener();
      });
    },
    async status(actor) {
      const target = options.target?.selected(actor);
      if (target && options.target) {
        const live = await options.availableComponents(actor);
        const id = target.client_installation ?? target.installation;
        const connected = !!live?.some(
          (row) => row.installationId === id && row.componentId === 'mcp:linkeemem'
        );
        const issue =
          !connected && options.connectionIssue
            ? await options.connectionIssue(actor, id, target.url)
            : undefined;
        return {
          ...options.target.clientStatus(target, connected, issue),
          ...(target.serve_local ? { localServer: await localStatus(actor) } : {})
        };
      }
      return localStatus(actor);
    },
    async start(actor, installationId, endpoint, mode) {
      const { owner, allowed } = await ownerControl(actor);
      await options.coordinate('linkeemem-start', async () => {
        const target =
          mode === 'server'
            ? undefined
            : await options.target!.select(
                actor,
                installationId,
                () => externalScan(true),
                options.existingClient,
                endpoint
              );
        const engine = await options.controls.view('keeco.memory');
        if (target) {
          if (!target.serve_local && engine.active)
            await options.controls.change(
              'keeco.memory',
              engine.revision,
              false,
              newEntityId(),
              owner.ownerId,
              allowed
            );
          if (!target.serve_local) {
            await options.hosted?.stop(actor);
            await options.listener.releaseMemoryListener();
          }
          await options.connect(
            actor,
            target.client_installation ?? installationId,
            target.url,
            target.url === endpoint && !target.requires_auth,
            (await options.scan()).listeners.find((peer) => peer.url === target.url)
              ?.protocolVersion
          );
          return;
        }
        const wasListening = options.listener.status().listening;
        const promoteClient =
          mode === 'server' && options.target.selected(actor)?.serve_local === 0;
        let enabledRevision: number | undefined;
        let listenerAttempted = false;
        const attempt: MemoryStartActivity = {
          stage: 'plugin',
          startedAt: new Date().toISOString()
        };
        activity = attempt;
        starting = true;
        try {
          if (promoteClient) await options.target.setServing(actor, true);
          if (engine.status !== 'enabled') {
            const result = await options.controls.change(
              'keeco.memory',
              engine.revision,
              true,
              newEntityId(),
              owner.ownerId,
              allowed
            );
            if (!engine.enabled) enabledRevision = result.revision;
            if (result.status !== 'enabled')
              throw new MemoryStartError('engine_unavailable', 'plugin');
          }
          listenerAttempted = true;
          stage('listener');
          await options.listener.start();
          await startHosted(actor, owner.ownerId);
        } catch (error) {
          attempt.failure = startFailure(error, attempt.stage);
          attempt.stage = attempt.failure.stage;
          if (listenerAttempted && !wasListening)
            await options.listener
              .releaseMemoryListener()
              .catch((cause: unknown) => options.restoreFailed(cause, 'rollback'));
          if (enabledRevision !== undefined)
            await options.controls
              .change('keeco.memory', enabledRevision, false, newEntityId(), owner.ownerId, allowed)
              .then((result) => {
                if (result.status !== 'disabled')
                  options.restoreFailed(new Error('memory_engine_not_disabled'), 'rollback');
              })
              .catch((cause: unknown) => options.restoreFailed(cause, 'rollback'));
          if (promoteClient)
            await options.target
              .setServing(actor, false)
              .catch((cause: unknown) => options.restoreFailed(cause, 'rollback'));
          throw error;
        } finally {
          starting = false;
        }
      });
    }
  };
  return {
    ...server,
    async resumeHosted() {
      const resume = resumeHosted;
      resumeHosted = undefined;
      if (!resume) return;
      activity = { stage: 'environment', startedAt: new Date().toISOString() };
      await resume().catch((error: unknown) => {
        if (activity) {
          activity.failure = startFailure(error, activity.stage);
          activity.stage = activity.failure.stage;
        }
        options.restoreFailed(error, 'resume');
      });
    },
    async restore(service: StandardPluginService) {
      const owner = await options.currentOwner();
      if (owner && options.listener && options.target) {
        try {
          const installed = await service.listInstallations(
            { tenantId: owner.tenantId, subjectId: owner.userId, subjectKind: 'user' },
            'mcp-server'
          );
          const receipt = installed.find(
            ({ revision, installation }) =>
              isShippedLinkeeMemDigest(revision.digest) &&
              installation.scopeKind === 'user' &&
              installation.scopeId === owner.userId &&
              installation.observedState !== 'tombstoned'
          );
          if (receipt) {
            const actor = {
              tenantId: owner.tenantId,
              subjectKind: 'user' as const,
              subjectId: owner.userId
            };
            const target = await options.target.restore(
              actor,
              receipt.installation.id,
              options.existingClient
            );
            const engine = await options.controls.view('keeco.memory');
            if (target && !target.serve_local && engine.active) {
              await options.controls.change(
                'keeco.memory',
                engine.revision,
                false,
                newEntityId(),
                owner.ownerId,
                async () => (await options.currentOwner())?.ownerId === owner.ownerId
              );
            } else if ((!target || target.serve_local) && engine.active) {
              await options.listener.start();
              if (options.hosted)
                resumeHosted = () =>
                  options.coordinate('linkeemem-start', async () => {
                    if (
                      (await options.currentOwner())?.ownerId === owner.ownerId &&
                      (await options.controls.view('keeco.memory')).active
                    )
                      await startHosted(actor, owner.ownerId);
                  });
            }
          } else if (options.engineAvailable()) await options.listener.restoreMemoryGrants();
        } catch (error) {
          options.restoreFailed(error, 'restore');
        }
      }
    }
  };
}

export { createManagedMemoryEngine } from './managed-engine.js';
