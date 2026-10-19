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
  personalLocalBundle,
  personalLocalRegistrations,
  platformBundle,
  resolveProfile,
  type Composition,
  type CompositionBundle,
  type CompositionPatch,
  type PersonalLocalPluginOptions,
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

interface PlatformRuntimeStart {
  readonly bundles: readonly CompositionBundle[];
  /** Trusted modules mounted after the foundation trio, in mount order. */
  readonly extraModules: readonly { name: string; plugin: Plugin }[];
  /** Entry ids of the extra modules, for reverse-order disposal. */
  readonly extraFiberIds: readonly string[];
  readonly monitorCapacity: number;
  readonly contextConfig: unknown;
  readonly patches: readonly CompositionPatch[];
  readonly ownerId: string;
}

/**
 * Application composition root: owns the official Cordis Context, mounts platform
 * plugins and coordinates shutdown. Deliberately lives in the app entry, not a package.
 */
async function startPlatformRuntime(start: PlatformRuntimeStart): Promise<PlatformRuntime> {
  const context = new Context();
  const harness = new HarnessBootstrap({ role: 'api', ownerId: start.ownerId });
  let monitorFiber: Fiber | undefined;
  let agentContextFiber: Fiber | undefined;
  let foundationFiber: Fiber | undefined;
  const extraFibers: Fiber[] = [];
  let composition: Composition | undefined;
  try {
    const profile = resolveProfile(
      start.bundles,
      {
        '@keeco/cordis': cordisManifest.version,
        '@keeco/cordis-plugin-loader': loaderManifest.version
      },
      start.patches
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
      agentContextRegistration(start.contextConfig),
      monitorRegistration(start.monitorCapacity),
      ...start.extraModules
    ]);
    foundationFiber = fibers.get('keeco-foundation');
    monitorFiber = fibers.get('keeco-monitor');
    agentContextFiber = fibers.get('keeco-agent-context');
    for (const id of start.extraFiberIds) {
      const fiber = fibers.get(id);
      if (!fiber) throw new Error(`Platform runtime module ${id} did not mount`);
      extraFibers.push(fiber);
    }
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
          // Reverse mount order: domain adapters before the storage owner,
          // so the single SQLite database closes after its borrowers.
          for (const fiber of [...extraFibers].reverse()) await release(() => fiber.dispose());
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
    const started = [foundationFiber, agentContextFiber, monitorFiber, ...extraFibers].filter(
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

/** The PostgreSQL API entrypoint's runtime: platform + api profile rows. */
export async function createPlatformRuntime(
  monitorCapacity: number,
  contextConfig: unknown = {},
  patches: readonly CompositionPatch[] = [],
  ownerId = 'api'
): Promise<PlatformRuntime> {
  return startPlatformRuntime({
    bundles: [platformBundle, apiBundle],
    extraModules: [],
    extraFiberIds: [],
    monitorCapacity,
    contextConfig,
    patches,
    ownerId
  });
}

export interface LocalPlatformRuntimeOptions extends PersonalLocalPluginOptions {
  readonly monitorCapacity: number;
  /** dataRoot database file; the composition opens it exactly once (interfaces.md §2). */
  readonly sqliteFilename: string;
  /** Harness bootstrap owner identity; defaults to 'local'. */
  readonly ownerId?: string;
  readonly contextConfig?: unknown;
  readonly patches?: readonly CompositionPatch[];
}

/**
 * The personal-local entrypoint's runtime (edge-cloud stage A): the same
 * composition mechanism with the platform rows plus the personal-local data
 * slice over the single SQLite owner. One process carries both logical
 * owner roles locally; no second runtime abstraction is created.
 */
export async function createLocalPlatformRuntime(
  options: LocalPlatformRuntimeOptions
): Promise<PlatformRuntime> {
  const registrations = personalLocalRegistrations(options.sqliteFilename, options);
  return startPlatformRuntime({
    bundles: [
      platformBundle,
      {
        ...personalLocalBundle,
        entries: [
          ...personalLocalBundle.entries.flatMap((entry) =>
            options.admissionRuns === true && entry.id === 'personal-local-sessions'
              ? [{ id: 'personal-local-runs', name: '@keeco/personal-local-runs' }, { ...entry }]
              : [{ ...entry }]
          ),
          ...(options.admissionRuns === true
            ? [{ id: 'keeco-office', name: '@keeco/plugins/builtin/office' }]
            : [])
        ]
      }
    ],
    extraModules: registrations.map((registration) => ({
      name: registration.name,
      plugin: registration.plugin
    })),
    extraFiberIds: registrations.map((registration) =>
      registration.name === '@keeco/storage-sqlite'
        ? 'personal-local-storage'
        : registration.name === '@keeco/personal-local-sessions'
          ? 'personal-local-sessions'
          : registration.name === '@keeco/personal-local-runs'
            ? 'personal-local-runs'
            : 'personal-local-model-catalog'
    ),
    monitorCapacity: options.monitorCapacity,
    contextConfig: options.contextConfig ?? {},
    patches: options.patches ?? [],
    ownerId: options.ownerId ?? 'local'
  });
}
