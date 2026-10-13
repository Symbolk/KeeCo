import { Context, type Fiber, type Plugin } from '@keeco/cordis';
import cordisManifest from '@keeco/cordis/package.json' with { type: 'json' };
import loaderManifest from '@keeco/cordis-plugin-loader/package.json' with { type: 'json' };
import type { AgentContextService } from '@keeco/agent-context';
import type { MonitorService } from '@keeco/monitor';
import { HarnessBootstrap } from '@keeco/execution-plane';
import {
  agentContextRegistration,
  apiBundle,
  monitorRegistration,
  openComposition,
  platformBundle,
  resolveProfile,
  type Composition,
  type CompositionPatch,
  type ResolvedProfile
} from '@keeco/plugins';

export const CORDIS_VERSION: string = cordisManifest.version;

export interface PlatformRuntime {
  readonly context: Context;
  readonly monitor: MonitorService;
  readonly agentContext: AgentContextService;
  /** Same Loader session buildApp continues with the API profile rows. */
  readonly composition: Composition;
  readonly compositionProfile: ResolvedProfile;
  readonly compositionRevisionId: string;
  /**
   * Unified DSH host owner for the API role (B01). The bootstrap is created
   * FIRST and closed LAST: business compositions consume its generation, so
   * it outlives their disposal.
   */
  readonly harness: HarnessBootstrap;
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
  contextConfig: unknown = {},
  patches: readonly CompositionPatch[] = [],
  ownerId = 'api'
): Promise<PlatformRuntime> {
  const context = new Context();
  const harness = new HarnessBootstrap({ role: 'api', ownerId });
  let monitorFiber: Fiber | undefined;
  let agentContextFiber: Fiber | undefined;
  let foundationFiber: Fiber | undefined;
  let composition: Composition | undefined;
  try {
    const profile = resolveProfile(
      [platformBundle, apiBundle],
      {
        '@keeco/cordis': cordisManifest.version,
        '@keeco/cordis-plugin-loader': loaderManifest.version
      },
      patches
    );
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
    foundation.session = { plugin: { ...foundation } };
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
      compositionProfile: profile,
      compositionRevisionId: profile.id,
      harness,
      get released() {
        return released;
      },
      close() {
        closing ??= (async () => {
          const failures: unknown[] = [];
          const release = async (work: () => Promise<unknown>) => {
            try {
              await work();
            } catch (error) {
              failures.push(error);
            }
          };
          await release(() => foundationFiber!.dispose());
          // Official Fiber disposal can resolve even when an effect failed.
          if (!released)
            failures.push(new Error('Foundation resource release was not acknowledged'));
          await release(() => agentContextFiber!.dispose());
          if (!agentContext.released)
            failures.push(new Error('Agent context service release was not acknowledged'));
          await release(() => monitorFiber!.dispose());
          await release(() => composition!.dispose());
          // The harness closes LAST: every business composition above may hold
          // a lease on its generation until this point (B01 close order).
          await release(() => harness.close());
          if (failures.length) throw new AggregateError(failures, 'Platform Cordis cleanup failed');
        })();
        return closing;
      }
    };
  } catch (error) {
    const started = [foundationFiber, agentContextFiber, monitorFiber].filter(
      (fiber) => fiber !== undefined
    );
    const releaseFailures: unknown[] = [];
    for (const fiber of started) {
      try {
        await fiber.dispose();
      } catch (reason) {
        releaseFailures.push(reason);
      }
    }
    const loader = await Promise.allSettled([composition?.dispose()]);
    const loaderFailures = loader.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    // Startup failed after the harness was created: release it too, in the
    // same reverse order the success path would have used (B01).
    const harnessSettled = await Promise.allSettled([harness.close()]);
    const harnessFailures = harnessSettled.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (releaseFailures.length || loaderFailures.length || harnessFailures.length)
      throw new AggregateError(
        [
          error,
          ...releaseFailures,
          ...loaderFailures.map((result) => result.reason),
          ...harnessFailures.map((result) => result.reason)
        ],
        'Platform Cordis activation failed and cleanup was incomplete',
        { cause: error }
      );
    throw error;
  }
}
