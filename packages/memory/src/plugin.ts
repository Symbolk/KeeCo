import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { CoreMemoryService, type CoreMemoryServiceOptions } from './core-memory-service.js';
import { MemoryService } from './service.js';
import type { MemoryStoreRepository } from './store.js';

declare module '@keeco/cordis' {
  interface Context {
    memory: MemoryServiceHost;
  }
}

export const memoryConfigSchema = z.strictObject({});

export type MemoryConfig = z.infer<typeof memoryConfigSchema>;

export interface MemoryPluginDeps {
  /** Per-tenant memory-store configuration repository. The pool stays with the composition root. */
  stores: MemoryStoreRepository;
  /** Self and collaboration core-memory ports. Collaboration access is injected, not discovered. */
  core: CoreMemoryServiceOptions;
}

/** Product name of the memory Cordis plugin, matching the 记忆（KeeCoMem） surface. */
export const KEECO_MEM_PLUGIN_NAME = 'KeeCoMem';

/**
 * KeeCoMem: official-Cordis host for the memory domain (store registry and
 * core memory). The plugin owns lifecycle only. Both services are constructed
 * once, exposed as `ctx.memory`, and on dispose their gates CLOSE then drain
 * so admitted writes finish before the pool owner closes the connection.
 * Injected stores are never closed here.
 */
export class MemoryServiceHost extends Service {
  readonly stores: MemoryService;
  readonly core: CoreMemoryService;

  constructor(ctx: Context, deps: MemoryPluginDeps) {
    super(ctx, 'memory');
    this.stores = new MemoryService(deps.stores);
    this.core = new CoreMemoryService(deps.core);
  }

  release(): Promise<void> {
    this.stores.close();
    this.core.close();
    return Promise.all([this.stores.drain(), this.core.drain()]).then(() => undefined);
  }

  get closed(): boolean {
    return this.stores.closed && this.core.closed;
  }
}

/**
 * Memory plugin factory. Repositories and the collaboration access port come
 * from the composition root — the plugin does not open a database or invent
 * a membership check.
 */
export function createMemoryPlugin(deps: MemoryPluginDeps): Plugin.Object<MemoryConfig> {
  return {
    name: KEECO_MEM_PLUGIN_NAME,
    Config: memoryConfigSchema,
    apply(ctx) {
      const host = new MemoryServiceHost(ctx, deps);
      ctx.effect(() => {
        return () => host.release();
      }, KEECO_MEM_PLUGIN_NAME);
    }
  };
}
