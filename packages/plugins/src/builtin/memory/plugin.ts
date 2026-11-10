import { Service, type Context } from '@keeco/cordis';
import type { PluginObject } from '@keeco/plugin-metadata';
import { z } from 'zod';
import type { CoreMemoryPort } from '@keeco/memory';

declare module '@keeco/cordis' {
  interface Context {
    memory: CoreMemoryHost;
  }
}

export const memoryConfigSchema = z.strictObject({});

export type MemoryConfig = z.infer<typeof memoryConfigSchema>;

export interface MemoryPluginDeps {
  /** Shared four-scope engine. Ownership authority is injected at the composition root. */
  core: CoreMemoryPort<unknown> | (() => Promise<CoreMemoryPort<unknown>>);
  start?(ctx: Context): Promise<void>;
}

/** Product name of the memory Cordis plugin, matching the 记忆（KeeCoMem） surface. */
export const KEECO_MEM_PLUGIN_NAME = 'KeeCoMem';

/** Cordis owns the engine lifetime; close admission before draining writes. */
export class CoreMemoryHost extends Service {
  readonly core: CoreMemoryPort<unknown>;

  constructor(ctx: Context, deps: { core: CoreMemoryPort<unknown> }) {
    super(ctx, 'memory');
    this.core = deps.core;
  }

  release(): Promise<void> {
    this.core.close();
    return this.core.drain();
  }

  get available(): boolean {
    return !this.core.closed;
  }

  get closed(): boolean {
    return this.core.closed;
  }
}

export function createMemoryPlugin(deps: MemoryPluginDeps): PluginObject<MemoryConfig> {
  return {
    name: KEECO_MEM_PLUGIN_NAME,
    session: {
      capabilities: ['memory.read', 'memory.write'],
      plugin: {
        name: 'memory-session',
        inject: ['sessionCapabilities'],
        apply(ctx) {
          const host = ctx.get('sessionCapabilities') as {
            register(context: Context, capabilities: readonly string[]): void;
          };
          host.register(ctx, ['memory.read', 'memory.write']);
        }
      }
    },
    Config: memoryConfigSchema,
    async apply(ctx) {
      const core = typeof deps.core === 'function' ? await deps.core() : deps.core;
      const host = new CoreMemoryHost(ctx, { core });
      ctx.effect(() => {
        return () => host.release();
      }, KEECO_MEM_PLUGIN_NAME);
      await deps.start?.(ctx);
    }
  };
}
