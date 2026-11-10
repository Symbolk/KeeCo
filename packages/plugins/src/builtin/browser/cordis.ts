/**
 * Cordis lifecycle for the browser builtin module. The bundle itself is
 * assembled by `defineBrowserUsePlugin` (the composition root still injects
 * the shared interaction store, authority source and launch settings); this
 * plugin is the ownership boundary the composition root mounts, so:
 *
 * - registration is explicit (`ctx.browserUse`), never a module-level
 *   singleton;
 * - readiness is observable (`host.ready`) — a disposed bundle is not ready
 *   even though the object still exists;
 * - release rides `ctx.effect`, so the fiber that mounted the module disposes
 *   the provider exactly once. The composition root's own shutdown hook may
 *   still call `close()` — the bundle memoizes it.
 *
 * Driver isolation is unchanged: `@keeco/browser-use-playwright` is imported
 * lazily by the bundle and never by this plugin.
 */

import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { BrowserUsePlugin } from './plugin.js';

declare module '@keeco/cordis' {
  interface Context {
    browserUse: BrowserUseHost;
  }
}

/** Product name of the browser Cordis plugin. */
export const BROWSER_USE_CORDIS_PLUGIN = 'keeco-browser-use';

/** The Cordis-owned browser capability surface (`ctx.browserUse`). */
export class BrowserUseHost extends Service {
  readonly plugin: BrowserUsePlugin;

  constructor(ctx: Context, plugin: BrowserUsePlugin) {
    super(ctx, 'browserUse');
    this.plugin = plugin;
  }

  /** Composed and not yet released. */
  get ready(): boolean {
    return !this.plugin.closed;
  }

  get providerId(): 'playwright' {
    return this.plugin.providerId;
  }

  get tools(): BrowserUsePlugin['tools'] {
    return this.plugin.tools;
  }

  release(): Promise<{ disposed: number; leftovers: number }> {
    return this.plugin.close();
  }
}

export function createBrowserUseCordisPlugin(plugin: BrowserUsePlugin): Plugin.Object {
  return {
    name: BROWSER_USE_CORDIS_PLUGIN,
    apply(ctx) {
      const host = new BrowserUseHost(ctx, plugin);
      ctx.effect(() => () => host.release(), BROWSER_USE_CORDIS_PLUGIN);
    }
  };
}
