import {
  StandardPluginError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import type { SqliteDatabase } from '@keeco/storage';
import type { DiscoveredMcpService } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import type { RuntimePluginControls } from '../../../composition/control.js';
import { detectLocalLinkeeMem, type openLocalLinkeeMem } from './local-client.js';
import { isShippedLinkeeMemDigest } from './offer.js';
import type { MemoryServerStatus } from '../public.js';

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
  engineAvailable(): boolean;
  restoreFailed(): void;
}

/** The plugin coordinates its client/server mode; all host effects use injected, authorized ports. */
export function createMemoryServerHost(options: MemoryServerHost) {
  let discoveryFailed = false;
  const server: {
    detect: () => ReturnType<typeof detectLocalLinkeeMem>;
    status(actor: StandardActor): Promise<MemoryServerStatus>;
    start(actor: StandardActor, installationId: string, endpoint?: string): Promise<void>;
  } = {
    detect: () => detectLocalLinkeeMem(options.scan),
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
        return options.target.clientStatus(target, connected, issue);
      }
      if (discoveryFailed) return { state: 'failed', reason: 'discovery' };
      const engine = await options.controls.view('keeco.memory');
      const listener = options.listener.status();
      if (engine.status === 'failed') return { state: 'failed', reason: 'engine' };
      if (!engine.available) return { state: 'unavailable', reason: 'engine' };
      if (!engine.active || engine.status !== 'enabled')
        return { state: 'stopped', reason: 'engine' };
      if (!listener.listening)
        return { state: listener.failed ? 'failed' : 'stopped', reason: 'listener' };
      return {
        state: 'running',
        ...('origin' in listener ? { origin: listener.origin } : {})
      };
    },
    async start(actor, installationId, endpoint) {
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
      await options.coordinate('linkeemem-start', async () => {
        const target = await options
          .target!.select(
            actor,
            installationId,
            () => options.scan(true),
            options.existingClient,
            endpoint
          )
          .then(
            (value) => {
              discoveryFailed = false;
              return value;
            },
            (cause) => {
              discoveryFailed =
                cause instanceof Error && cause.message === 'linkeemem_discovery_unavailable';
              throw cause;
            }
          );
        const engine = await options.controls.view('keeco.memory');
        if (target) {
          if (engine.active)
            await options.controls.change(
              'keeco.memory',
              engine.revision,
              false,
              newEntityId(),
              owner.ownerId,
              allowed
            );
          await options.listener.releaseMemoryListener();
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
        let enabledRevision: number | undefined;
        let listenerAttempted = false;
        try {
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
            if (result.status !== 'enabled') throw new Error('memory_engine_unavailable');
          }
          listenerAttempted = true;
          await options.listener.start();
        } catch (error) {
          if (listenerAttempted && !wasListening)
            await options.listener.releaseMemoryListener().catch(() => options.restoreFailed());
          if (enabledRevision !== undefined)
            await options.controls
              .change('keeco.memory', enabledRevision, false, newEntityId(), owner.ownerId, allowed)
              .then((result) => {
                if (result.status !== 'disabled') options.restoreFailed();
              })
              .catch(() => options.restoreFailed());
          throw error;
        }
      });
    }
  };
  return {
    ...server,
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
            if (target && engine.active) {
              await options.controls.change(
                'keeco.memory',
                engine.revision,
                false,
                newEntityId(),
                owner.ownerId,
                async () => (await options.currentOwner())?.ownerId === owner.ownerId
              );
            } else if (!target && engine.active) await options.listener.start();
          } else if (options.engineAvailable()) await options.listener.restoreMemoryGrants();
        } catch (cause) {
          discoveryFailed =
            cause instanceof Error && cause.message === 'linkeemem_discovery_unavailable';
          options.restoreFailed();
        }
      }
    }
  };
}
