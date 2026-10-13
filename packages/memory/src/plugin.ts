import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { CoreMemory } from './core-memory.js';

declare module '@keeco/cordis' {
  interface Context {
    memory: CoreMemoryHost;
  }
}

export const memoryConfigSchema = z.strictObject({});

export type MemoryConfig = z.infer<typeof memoryConfigSchema>;

export interface MemoryPluginDeps {
  /** Shared four-scope engine. Ownership authority is injected at the composition root. */
  core: CoreMemory<unknown>;
}

/** Product name of the memory Cordis plugin, matching the 记忆（KeeCoMem） surface. */
export const KEECO_MEM_PLUGIN_NAME = 'KeeCoMem';

/** Cordis owns the engine lifetime; close admission before draining writes. */
export class CoreMemoryHost extends Service {
  readonly core: CoreMemory<unknown>;

  constructor(ctx: Context, deps: MemoryPluginDeps) {
    super(ctx, 'memory');
    this.core = deps.core;
  }

  release(): Promise<void> {
    this.core.close();
    return this.core.drain();
  }

  get closed(): boolean {
    return this.core.closed;
  }
}

export function createMemoryPlugin(deps: MemoryPluginDeps): Plugin.Object<MemoryConfig> {
  return {
    name: KEECO_MEM_PLUGIN_NAME,
    session: {
      capabilities: ["memory.read","memory.write"],
      plugin: {
        name: 'memory-session',
        inject: ['sessionCapabilities'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(context: import('@keeco/cordis').Context, capabilities: readonly string[]): void;
          };
          host.register(ctx, ["memory.read","memory.write"]);
        }
      }
    },
    Config: memoryConfigSchema,
    apply(ctx) {
      const host = new CoreMemoryHost(ctx, deps);
      ctx.effect(() => {
        return () => host.release();
      }, KEECO_MEM_PLUGIN_NAME);
    }
  };
}
