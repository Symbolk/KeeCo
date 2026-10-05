import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import type { MemoryWorkbenchPlugin, MemoryWorkbenchStore } from './ports.js';
import { MemoryWorkbenchService } from './service.js';

declare module '@keeco/cordis' {
  interface Context {
    memoryWorkbench: MemoryWorkbenchServiceHost;
  }
}

export const memoryWorkbenchConfigSchema = z.strictObject({});

export type MemoryWorkbenchConfig = z.infer<typeof memoryWorkbenchConfigSchema>;

export interface MemoryWorkbenchServicePluginDeps {
  store: MemoryWorkbenchStore;
  /** External memory providers (OpenViking and unavailable stand-ins). Not Cordis plugins. */
  plugins?: readonly (MemoryWorkbenchPlugin | null | undefined)[];
}

/** KeeCoMem workbench facet. External providers (OpenViking) stay injected ports. */
export const KEECO_MEM_WORKBENCH_PLUGIN_NAME = 'KeeCoMem.workbench';

/**
 * KeeCoMem workbench host. The plugin owns lifecycle: the service is
 * constructed once, exposed as `ctx.memoryWorkbench`, and on dispose the gate
 * closes and admitted calls drain. The store and external provider clients
 * stay with the composition root.
 */
export class MemoryWorkbenchServiceHost extends Service {
  readonly workbench: MemoryWorkbenchService;

  constructor(ctx: Context, deps: MemoryWorkbenchServicePluginDeps) {
    super(ctx, 'memoryWorkbench');
    this.workbench = new MemoryWorkbenchService(deps.store, deps.plugins ?? []);
  }

  release(): Promise<void> {
    this.workbench.close();
    return this.workbench.drain();
  }

  get closed(): boolean {
    return this.workbench.closed;
  }
}

export function createMemoryWorkbenchPlugin(
  deps: MemoryWorkbenchServicePluginDeps
): Plugin.Object<MemoryWorkbenchConfig> {
  return {
    name: KEECO_MEM_WORKBENCH_PLUGIN_NAME,
    Config: memoryWorkbenchConfigSchema,
    apply(ctx) {
      const host = new MemoryWorkbenchServiceHost(ctx, deps);
      ctx.effect(() => {
        return () => host.release();
      }, KEECO_MEM_WORKBENCH_PLUGIN_NAME);
    }
  };
}
