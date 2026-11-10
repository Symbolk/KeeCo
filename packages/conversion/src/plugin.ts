import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { ConversionService, type ConversionServiceDeps } from './service.js';

declare module '@keeco/cordis' {
  interface Context {
    conversion: ConversionServiceHost;
  }
}

export const conversionConfigSchema = z.strictObject({
  /** Recovery sweep cadence (legacy observe interval: 2s). */
  sweepIntervalMs: z.number().int().min(100).max(60_000).default(2000),
  /** Recovery lease TTL; a crashed owner's jobs become claimable after it. */
  leaseTtlMs: z.number().int().min(1000).max(600_000).default(30_000),
  /** Max jobs one sweep tick drives concurrently. */
  sweepBatch: z.number().int().min(1).max(64).default(8),
  /** Background observation horizon per job (legacy: 30 minutes). */
  observationTimeoutMs: z.number().int().min(60_000).max(86_400_000).default(1_800_000)
});

export type ConversionConfig = z.infer<typeof conversionConfigSchema>;

/**
 * Official-Cordis host for the Conversion domain service. The plugin owns
 * nothing but lifecycle: the service is constructed once, exposed as
 * `ctx.conversion`, its recovery sweep starts on apply, and on dispose the
 * gate CLOSES (new calls reject), the sweep stops claiming, and disposal
 * waits for admitted calls and the in-flight sweep to settle. The store,
 * pool, audit writer and every cross-domain port are injected by the
 * composition root and remain its property; dispose never closes them.
 */
export class ConversionServiceHost extends Service {
  readonly conversion: ConversionService;

  constructor(ctx: Context, deps: ConversionServiceDeps, config: ConversionConfig) {
    super(ctx, 'conversion');
    this.conversion = new ConversionService({
      ...deps,
      sweepIntervalMs: config.sweepIntervalMs,
      leaseTtlMs: config.leaseTtlMs,
      sweepBatch: config.sweepBatch,
      observationTimeoutMs: config.observationTimeoutMs
    });
  }

  /** Real shutdown: stop the sweep, stop accepting work, wait for in-flight
   * calls and sweep steps to converge. Leases expire on their own; jobs in
   * progress remain active rows the next process reclaims. */
  release(): Promise<void> {
    this.conversion.close();
    return this.conversion.drain();
  }

  get closed(): boolean {
    return this.conversion.closed;
  }
}

/**
 * Conversion plugin factory. Dependencies (store, transactor, audit, source /
 * experience / collaboration / receipt / product ports) are injected by the
 * composition root — the plugin never invents an authority or a default-allow
 * substitute.
 */
export function createConversionPlugin(
  deps: ConversionServiceDeps
): Plugin.Object<ConversionConfig> {
  return {
    name: 'keeco-conversion',
    Config: conversionConfigSchema,
    apply(ctx, config) {
      const host = new ConversionServiceHost(ctx, deps, config);
      host.conversion.startSweep();
      ctx.effect(() => {
        // Return the promise: Cordis chains it into dispose, so disposal
        // resolves only after in-flight work has converged.
        return () => host.release();
      }, 'keeco-conversion-service');
    }
  };
}
