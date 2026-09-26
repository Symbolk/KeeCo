import { Context, type Fiber, type Plugin } from 'cordis';
import cordisManifest from 'cordis/package.json' with { type: 'json' };
import loaderManifest from '@cordisjs/plugin-loader/package.json' with { type: 'json' };
import type { AgentContextService } from '@keeco/agent-context';
import type { MonitorService } from '@keeco/monitor';
import {
  agentContextRegistration,
  apiBundle,
  monitorRegistration,
  openComposition,
  platformBundle,
  resolveProfile,
  type Composition
} from '@keeco/plugins';

export const CORDIS_VERSION: string = cordisManifest.version;

export interface PlatformRuntime {
  readonly context: Context;
  readonly monitor: MonitorService;
  readonly agentContext: AgentContextService;
  /** Same Loader session buildApp continues with the API profile rows. */
  readonly composition: Composition;
  readonly compositionRevisionId: string;
  /** True once the foundation effect reported actual release; not a general disposal proof. */
  get released(): boolean;
  close(): Promise<void>;
}

/**
 * Application composition root: owns the official Cordis Context, mounts platform
 * plugins and coordinates shutdown. Deliberately lives in the app entry, not a package.
 */
export async function createPlatformRuntime(
  monitorCapacity: number,
  contextConfig: unknown = {}
): Promise<PlatformRuntime> {
  const context = new Context();
  let monitorFiber: Fiber | undefined;
  let agentContextFiber: Fiber | undefined;
  let foundationFiber: Fiber | undefined;
  let composition: Composition | undefined;
  try {
    const profile = resolveProfile([platformBundle, apiBundle], {
      cordis: cordisManifest.version,
      '@cordisjs/plugin-loader': loaderManifest.version
    });
    composition = openComposition(context, profile.entries);
    let released = false;
    const foundation: Plugin = {
      name: 'keeco-foundation',
      inject: ['monitor'],
      apply(scope: Context) {
        const monitor = scope.monitor;
        scope.effect(() => {
          monitor.record({
            layer: 'L4',
            level: 'info',
            component: 'cordis',
            name: 'scope.activated',
            message: 'Official Cordis foundation scope activated'
          });
          return () => {
            released = true;
            monitor.record({
              layer: 'L4',
              level: 'info',
              component: 'cordis',
              name: 'scope.released',
              message: 'Foundation effect release acknowledged'
            });
          };
        }, 'keeco-foundation-observer');
      }
    };
    const fibers = await composition.mountAll([
      { name: '@keeco/foundation', plugin: foundation },
      agentContextRegistration(contextConfig),
      monitorRegistration(monitorCapacity)
    ]);
    foundationFiber = fibers.get('keeco-foundation');
    monitorFiber = fibers.get('keeco-monitor');
    agentContextFiber = fibers.get('keeco-agent-context');
    const monitor = context.monitor;
    const agentContext = context.agentContext;
    let closing: Promise<void> | undefined;
    return {
      context,
      monitor,
      agentContext,
      composition,
      compositionRevisionId: profile.id,
      get released() {
        return released;
      },
      close() {
        closing ??= (async () => {
          await foundationFiber!.dispose();
          // Official dispose resolving is not a proof that each effect released successfully.
          if (!released) throw new Error('Foundation resource release was not acknowledged');
          await agentContextFiber!.dispose();
          if (!agentContext.released)
            throw new Error('Agent context service release was not acknowledged');
          await monitorFiber!.dispose();
          await composition!.dispose();
        })();
        return closing;
      }
    };
  } catch (error) {
    const started = [foundationFiber, agentContextFiber, monitorFiber].filter(
      (fiber) => fiber !== undefined
    );
    await Promise.allSettled(started.map((fiber) => fiber!.dispose()));
    await composition?.dispose();
    throw error;
  }
}
