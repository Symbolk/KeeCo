import { Context, type Fiber, type Plugin } from 'cordis';
import cordisManifest from 'cordis/package.json' with { type: 'json' };
import {
  agentContextConfigSchema,
  agentContextPlugin,
  type AgentContextService
} from '@keeco/agent-context';
import { monitorPlugin, type MonitorService } from '@keeco/monitor';

export const CORDIS_VERSION: string = cordisManifest.version;

export interface PlatformRuntime {
  readonly context: Context;
  readonly monitor: MonitorService;
  readonly agentContext: AgentContextService;
  /** True once the foundation effect reported actual release; not a general disposal proof. */
  get released(): boolean;
  close(): Promise<void>;
}

/**
 * Application composition root: owns the official Cordis Context, mounts platform
 * plugins and coordinates shutdown. Deliberately lives in the app entry, not a package.
 */
export async function createPlatformRuntime(monitorCapacity: number): Promise<PlatformRuntime> {
  const context = new Context();
  let monitorFiber: Fiber | undefined;
  let agentContextFiber: Fiber | undefined;
  let foundationFiber: Fiber | undefined;
  try {
    monitorFiber = context.plugin(monitorPlugin, { capacity: monitorCapacity });
    await monitorFiber;
    const monitor = context.monitor;
    agentContextFiber = context.plugin(agentContextPlugin, agentContextConfigSchema.parse({}));
    await agentContextFiber;
    const agentContext = context.agentContext;
    let released = false;
    const foundation: Plugin = {
      name: 'keeco-foundation',
      apply(scope: Context) {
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
    foundationFiber = context.plugin(foundation);
    await foundationFiber;
    let closing: Promise<void> | undefined;
    return {
      context,
      monitor,
      agentContext,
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
        })();
        return closing;
      }
    };
  } catch (error) {
    const started = [foundationFiber, agentContextFiber, monitorFiber].filter(
      (fiber) => fiber !== undefined
    );
    await Promise.allSettled(started.map((fiber) => fiber!.dispose()));
    throw error;
  }
}
