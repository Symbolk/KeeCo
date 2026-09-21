import type { PluginInstallationRecord, PluginPackageRecord } from './types.js';

/**
 * Activation port (P10 batch 3): the boundary between the lifecycle state
 * machine and an actual execution assembly. Implementations must confirm
 * real resource acquisition/release — `release()` resolves only after the
 * plugin's resources are actually freed (per the foundation rule: a callback
 * marker alone is not disposal proof). The production implementation is the
 * Cordis activator in apps/api (official `Context.plugin` + `Fiber.dispose`);
 * untrusted packages never reach this port (blocked at enable).
 */
export interface PluginActivationHandle {
  release(): Promise<void>;
}

export interface PluginActivator {
  activate(
    pkg: PluginPackageRecord,
    installation: PluginInstallationRecord
  ): Promise<PluginActivationHandle>;
}
