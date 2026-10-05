import type { RunStore, ServiceObservation } from '@keeco/agent-runtime';
import type { NativeTextOptions } from './cordis-native-text.js';
import { ownedNativePlugin } from './cordis-native-executor.js';

export interface NativeRunObservation {
  readonly eventId: string;
  readonly tenantId: string;
  readonly runId: string;
  readonly name: string;
  readonly status: string;
  readonly signal: AbortSignal;
}
declare module '@keeco/cordis' {
  interface Events {
    'keeco/run-observed'(event: NativeRunObservation): void | Promise<void>;
  }
}

/** Read-only, best-effort notifications; neither an execution driver nor an authorization grant. */
export async function publishNativeRunObservation(
  options: NativeTextOptions,
  ledger: RunStore,
  observation: ServiceObservation,
  onFailure: (installationId: string) => void
): Promise<void> {
  if (!observation.runId || !observation.name.startsWith('run.')) return;
  const run = await ledger.getRun(observation.runId);
  if (!run) return;
  for (const installation of await options.lifecycle.store.listInstallations(run.tenantId)) {
    const owned = await ownedNativePlugin(options, run.tenantId, installation.id);
    if (
      !owned ||
      !Array.isArray(owned.pkg.manifest['contributions']) ||
      !owned.pkg.manifest['contributions'].includes('events')
    )
      continue;
    try {
      const lease = await options.bootstrap.acquire({
        generationId: owned.generation.id,
        publicationId: owned.generation.publicationId,
        bindingId: `event:${run.id}`,
        kind: 'background'
      });
      try {
        await owned.generation.internalContext().parallel(
          'keeco/run-observed',
          Object.freeze({
            eventId: `${run.id}:${observation.name}:${run.status}`,
            tenantId: run.tenantId,
            runId: run.id,
            name: observation.name,
            status: run.status,
            signal: lease.cancellation.signal
          })
        );
      } finally {
        await lease.release();
      }
    } catch {
      onFailure(installation.id);
    }
  }
}
