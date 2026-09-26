import { Context, type Fiber } from 'cordis';
import cordisManifest from 'cordis/package.json' with { type: 'json' };
import loaderManifest from '@cordisjs/plugin-loader/package.json' with { type: 'json' };
import type { ExecutionWorkerOptions } from '@keeco/execution-plane';
import type { AppConfig } from '@keeco/config';
import { composeExecutionWorker, runExecutionWorker } from '@keeco/execution-plane';
import type { ServiceObservation } from '@keeco/agent-runtime';
import {
  automationRegistration,
  officeRegistration,
  officeScopeBundle,
  openComposition,
  PgCompositionPublicationStore,
  assertUnpublishedComposition,
  executionCompositionScope,
  resolveProfile,
  workerBundle,
  workerCapabilityBundle,
  type Composition
} from '@keeco/plugins';

type Disposable = { dispose(): Promise<unknown> };

/** Release every Cordis owner before reporting failures, so no later owner is skipped. */
export async function releaseWorkerCompositions(resources: {
  automationFibers: readonly Disposable[];
  officeFibers: readonly Disposable[];
  officeCompositions: readonly Disposable[];
  capabilityCompositions: readonly Disposable[];
  composition: Disposable;
}): Promise<void> {
  const failures: { name: string; reason: unknown }[] = [];
  for (const [name, owners] of [
    ['automation', resources.automationFibers],
    ['office-fibers', resources.officeFibers],
    ['office-compositions', resources.officeCompositions],
    ['capability-compositions', resources.capabilityCompositions],
    ['worker-composition', [resources.composition]]
  ] as const) {
    const settled = await Promise.allSettled(owners.map((owner) => owner.dispose()));
    settled.forEach((result) => {
      if (result.status === 'rejected') failures.push({ name, reason: result.reason });
    });
  }
  if (failures.length)
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      `Worker compositions were not fully released: ${failures.map((failure) => failure.name).join(', ')}`
    );
}

/**
 * `keeco worker` (O06/P17): the independent execution worker — the same
 * domain service, store contract and admission semantics as the API's
 * in-process pump, running as its own process so execution capacity scales
 * independently of the Gateway.
 *
 *   keeco worker [--config file]            run until SIGINT/SIGTERM, then drain
 *   keeco worker --once [--config file]     one recover+dispatch pass, then exit
 *   keeco worker --trusted-local            single-operator profile WITHOUT the
 *                                           binding authority (never in an
 *                                           authenticated deployment)
 *
 * Observations are bounded JSON lines on stderr; no credential values are
 * ever logged.
 */
export async function workerCommand(args: string[], config: AppConfig): Promise<void> {
  const trustedLocal = args.includes('--trusted-local');
  const once = args.includes('--once');
  const unknown = args.filter(
    (arg) => arg.startsWith('-') && arg !== '--trusted-local' && arg !== '--once'
  );
  if (unknown.length > 0)
    throw new Error(`Unknown worker option: ${unknown[0]} (worker --once | --trusted-local)`);
  const onObservation = (observation: ServiceObservation) =>
    console.error(
      JSON.stringify({
        layer: observation.layer,
        level: observation.level,
        component: observation.component,
        name: observation.name,
        message: observation.message,
        ...(observation.runId ? { runId: observation.runId } : {}),
        ...(observation.callId ? { callId: observation.callId } : {})
      })
    );
  const context = new Context();
  const host = {
    cordis: cordisManifest.version,
    '@cordisjs/plugin-loader': loaderManifest.version
  };
  const profile = resolveProfile([workerBundle, workerCapabilityBundle], host);
  const beforePass: NonNullable<ExecutionWorkerOptions['beforePass']> = (pool) =>
    assertUnpublishedComposition(
      new PgCompositionPublicationStore(pool),
      executionCompositionScope(config.runtime.tenantId, config.runtime.workspaceId)
    );
  const composition = openComposition(context, profile.entries);
  const capabilityCompositions = new Map<Context, Composition>();
  const mountCapability: NonNullable<ExecutionWorkerOptions['mountCapability']> = (
    scope,
    registration
  ) => {
    let mounted = capabilityCompositions.get(scope);
    if (!mounted) {
      mounted = openComposition(scope, profile.entries);
      capabilityCompositions.set(scope, mounted);
    }
    return mounted.mount(registration);
  };
  const automationFibers: Fiber[] = [];
  const officeFibers = new Set<Fiber>();
  const officeCompositions = new Set<Composition>();
  const mountAutomation: NonNullable<ExecutionWorkerOptions['mountAutomation']> = async (
    execution,
    pool
  ) => {
    automationFibers.push(
      await composition.mount(automationRegistration({ pool, execution, autoPoll: false }))
    );
    return context.automation;
  };
  const mountOffice: NonNullable<ExecutionWorkerOptions['mountOffice']> = async (options) => {
    const scope = context.isolate('office');
    const officeComposition = openComposition(
      scope,
      resolveProfile([officeScopeBundle], host).entries
    );
    officeCompositions.add(officeComposition);
    try {
      const fiber = await officeComposition.mount(officeRegistration(options));
      officeFibers.add(fiber);
      return {
        host: scope.office,
        release: async () => {
          const fiberResult = await Promise.allSettled([fiber.dispose()]);
          const compositionResult = await Promise.allSettled([officeComposition.dispose()]);
          if (fiberResult[0]?.status === 'fulfilled') officeFibers.delete(fiber);
          if (compositionResult[0]?.status === 'fulfilled')
            officeCompositions.delete(officeComposition);
          const failures = [...fiberResult, ...compositionResult].filter(
            (result): result is PromiseRejectedResult => result.status === 'rejected'
          );
          if (failures.length)
            throw new AggregateError(
              failures.map((result) => result.reason),
              'Office Cordis resources were not fully released'
            );
        }
      };
    } catch (cause) {
      try {
        await officeComposition.dispose();
        officeCompositions.delete(officeComposition);
      } catch (releaseError) {
        throw new AggregateError(
          [cause, releaseError],
          'Office candidate activation and cleanup both failed',
          { cause: releaseError }
        );
      }
      throw cause;
    }
  };
  try {
    if (once) {
      const worker = await composeExecutionWorker({
        context,
        config,
        compositionAdmission: {
          scope: executionCompositionScope(config.runtime.tenantId, config.runtime.workspaceId),
          localPublicationId: null
        },
        beforePass,
        mountCapability,
        mountAutomation,
        mountOffice,
        onObservation,
        ...(trustedLocal ? { trustedLocal: true } : {})
      });
      try {
        const dispatched = await worker.runOnce();
        console.log(JSON.stringify({ dispatched }));
      } finally {
        await worker.close();
      }
      return;
    }
    const code = await runExecutionWorker({
      context,
      config,
      compositionAdmission: {
        scope: executionCompositionScope(config.runtime.tenantId, config.runtime.workspaceId),
        localPublicationId: null
      },
      beforePass,
      mountCapability,
      mountAutomation,
      mountOffice,
      onObservation,
      ...(trustedLocal ? { trustedLocal: true } : {})
    });
    if (code !== 0) process.exitCode = code;
  } finally {
    await releaseWorkerCompositions({
      automationFibers,
      officeFibers: [...officeFibers],
      officeCompositions: [...officeCompositions],
      capabilityCompositions: [...capabilityCompositions.values()],
      composition
    });
  }
}
