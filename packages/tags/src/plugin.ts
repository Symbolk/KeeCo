import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { TagsService, type TagsServiceDeps } from './service.js';

declare module '@keeco/cordis' {
  interface Context {
    tags: TagsServiceHost;
  }
}

export const tagsConfigSchema = z.strictObject({});

export type TagsConfig = z.infer<typeof tagsConfigSchema>;

/**
 * Official-Cordis host for the global tag domain service. The plugin owns
 * nothing but lifecycle: the service is constructed once with the injected
 * ports, exposed on the context as `ctx.tags`, and CLOSED on dispose — after
 * that every service entry point rejects. The store and audit writer belong
 * to the composition root and are never closed here. Disposal WAITS for the
 * calls the service already admitted: release() closes the gate and then
 * awaits drain(), so once the plugin's dispose settles, no owned write is
 * still in flight and the pool's owner may close it safely (Cordis chains
 * promise-returning effect teardowns into dispose).
 */
export class TagsServiceHost extends Service {
  readonly tags: TagsService;

  constructor(ctx: Context, deps: TagsServiceDeps) {
    super(ctx, 'tags');
    this.tags = new TagsService(deps);
  }

  /** Real shutdown: stop accepting work, then wait for admitted calls to
   * converge. Injected dependencies are left to their owner. */
  release(): Promise<void> {
    this.tags.close();
    return this.tags.drain();
  }

  get closed(): boolean {
    return this.tags.closed;
  }
}

/**
 * Tags plugin factory. Dependencies (store, audit, transactor, permission
 * port, usage reader) are injected by the composition root — the plugin
 * never invents a default-allow permission source or a usage source.
 */
export function createTagsPlugin(deps: TagsServiceDeps): Plugin.Object<TagsConfig> {
  return {
    name: 'keeco-tags',
    Config: tagsConfigSchema,
    apply(ctx) {
      const host = new TagsServiceHost(ctx, deps);
      ctx.effect(() => {
        // Return the promise: Cordis chains it into dispose, so disposal
        // resolves only after in-flight service calls have converged.
        return () => host.release();
      }, 'keeco-tags-service');
    }
  };
}
