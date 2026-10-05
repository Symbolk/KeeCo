import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { BrandingService, type BrandingServiceDeps } from './service.js';

declare module '@keeco/cordis' {
  interface Context {
    branding: BrandingServiceHost;
  }
}

export const brandingConfigSchema = z.strictObject({
  /** Legacy fixed-window upload limiter: 10 per user+slot per minute. */
  uploadRateLimit: z.number().int().min(1).max(1000).default(10),
  uploadRateWindowMs: z.number().int().min(1000).max(3_600_000).default(60_000)
});

export type BrandingConfig = z.infer<typeof brandingConfigSchema>;

/**
 * Official-Cordis host for the Branding domain service. The plugin owns
 * nothing but lifecycle: the service is constructed once, exposed on the
 * context as `ctx.branding`, and CLOSED on dispose — after that every
 * service entry point rejects. The store, pool and audit writer are injected
 * by the composition root and remain its property; dispose never closes
 * them. Disposal WAITS for the calls the service already admitted: release()
 * closes the gate and then awaits drain(), so once the plugin's dispose
 * settles, no owned write is still in flight and the pool's owner may close
 * it safely (Cordis chains promise-returning effect teardowns into dispose).
 */
export class BrandingServiceHost extends Service {
  readonly branding: BrandingService;

  constructor(ctx: Context, deps: BrandingServiceDeps) {
    super(ctx, 'branding');
    this.branding = new BrandingService(deps);
  }

  /** Real shutdown: stop accepting work, then wait for admitted calls to
   * converge. Injected dependencies are left to their owner. */
  release(): Promise<void> {
    this.branding.close();
    return this.branding.drain();
  }

  get closed(): boolean {
    return this.branding.closed;
  }
}

/**
 * Branding plugin factory. Dependencies (store, host resolver, audit,
 * transactor, permission port) are injected by the composition root — the
 * plugin itself never invents a host authority or a default-allow permission
 * source.
 */
export function createBrandingPlugin(deps: BrandingServiceDeps): Plugin.Object<BrandingConfig> {
  return {
    name: 'keeco-branding',
    Config: brandingConfigSchema,
    apply(ctx) {
      const host = new BrandingServiceHost(ctx, deps);
      ctx.effect(() => {
        // Return the promise: Cordis chains it into dispose, so disposal
        // resolves only after in-flight service calls have converged.
        return () => host.release();
      }, 'keeco-branding-service');
    }
  };
}
