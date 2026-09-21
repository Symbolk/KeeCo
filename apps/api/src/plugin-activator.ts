import type { Context, Fiber, Plugin } from 'cordis';
import type {
  PluginActivationHandle,
  PluginActivator,
  PluginInstallationRecord,
  PluginPackageRecord
} from '@keeco/plugin-platform';

/**
 * Trusted plugin module registry: the ONLY code that may be activated
 * in-process. Entries are statically imported first-party modules keyed by
 * `sourceNamespace/packageKey@version` — an explicit allow-list compiled
 * into the application, never derived from bundle bytes (P13), remote
 * sources, or user input. Empty by default: no third-party code runs in the
 * API process until a first-party module is added here.
 */
export const trustedPluginModules: Record<string, Plugin> = {};

/**
 * Cordis activation assembly (P10 batch 3): applies the allow-listed module
 * under the application's root Context via the official `Context.plugin`
 * API; release is the Fiber's dispose — resolved only after Cordis has run
 * the scope's disposals. A package without a registry entry fails closed.
 */
export class CordisPluginActivator implements PluginActivator {
  constructor(
    private readonly root: Context,
    private readonly registry: Record<string, Plugin> = trustedPluginModules
  ) {}

  async activate(
    pkg: PluginPackageRecord,
    _installation: PluginInstallationRecord
  ): Promise<PluginActivationHandle> {
    const key = `${pkg.sourceNamespace}/${pkg.packageKey}@${pkg.version}`;
    const plugin = this.registry[key];
    if (!plugin) {
      throw new Error(
        `no trusted module registered for ${key}; bundle loading arrives with P13 artifacts`
      );
    }
    const fiber: Fiber = this.root.plugin(plugin);
    await fiber; // activation settled (or rejects)
    return {
      release: () => fiber.dispose()
    };
  }
}
