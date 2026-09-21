/**
 * E01 round-6 — API ASSEMBLY adapter for the plugin execution接点. The target
 * itself (trusted-context verification, per-call operation bound, cancellation)
 * lives in @keeco/agent-runtime's execution domain
 * (`execution/plugin-target.ts`) so an independent worker imports the SAME
 * rules; this module only owns what belongs to the composition root: the
 * production registry of first-party executors.
 */
export {
  PluginExecutionTarget,
  createPluginTarget,
  externalEffectUnknown,
  pluginCapabilityId,
  type PluginExternalUnknownResult,
  type PluginOperation,
  type PluginOperationContext,
  type PluginOperationExecutor
} from '@keeco/agent-runtime';

import type { PluginOperationExecutor } from '@keeco/agent-runtime';

/**
 * Production registry (E01 round-9 registration interface). First-party
 * plugin executors (Office via packages/office, the MCP adapter) register
 * themselves BEFORE the app assembles `createPluginTarget(trustedPluginExecutors)`
 * — the target snapshots the registry at construction, so registration must
 * happen during plugin/service module init, never after startup. The registry
 * starts EMPTY at process boot. The composition root registers first-party
 * Office (`keeco/office`) when Document+artifacts exist, and MCP executors
 * when `config.mcp.servedPackages` is non-empty. Until those fire, `plugin.*`
 * stays undeclared (unknown_capability) — never a success stand-in.
 *
 * Writers' contract (Office/MCP):
 * ```ts
 * registerTrustedPluginExecutor({
 *   pluginKey: 'office',            // → capability 'plugin.office'
 *   version: '<capability version the target will declare>',
 *   operations: [{ name: 'fs.write', sideEffect: 'external-unknown',
 *     handler: async (context) => { … return record | externalEffectUnknown(reason, detail) } }],
 *   inputSchema: { … }              // optional base schema; `operation` enum is merged
 * });
 * ```
 * Duplicate (pluginKey, version) registration throws at startup rather than
 * silently shadowing an earlier executor.
 */
const trustedExecutorRegistry: PluginOperationExecutor[] = [];

export const trustedPluginExecutors: readonly PluginOperationExecutor[] = trustedExecutorRegistry;

export function registerTrustedPluginExecutor(executor: PluginOperationExecutor): void {
  if (
    trustedExecutorRegistry.some(
      (existing) =>
        existing.pluginKey === executor.pluginKey && existing.version === executor.version
    )
  )
    throw new Error(
      `trusted plugin executor ${executor.pluginKey}@${executor.version} is already registered; refusing to shadow it`
    );
  trustedExecutorRegistry.push(executor);
}

/** Composition-root rebuilds (tests calling buildApp again) replace the slot. */
export function registerOrReplaceTrustedPluginExecutor(executor: PluginOperationExecutor): void {
  unregisterTrustedPluginExecutor(executor.pluginKey, executor.version);
  trustedExecutorRegistry.push(executor);
}

/** Drop a previous composition-root executor. No-op when the slot is empty. */
export function unregisterTrustedPluginExecutor(pluginKey: string, version: string): void {
  const index = trustedExecutorRegistry.findIndex(
    (existing) => existing.pluginKey === pluginKey && existing.version === version
  );
  if (index >= 0) trustedExecutorRegistry.splice(index, 1);
}

/** Close-path: only this instance, so a newer rebuild is not yanked. */
export function unregisterTrustedPluginExecutorInstance(executor: PluginOperationExecutor): void {
  const index = trustedExecutorRegistry.indexOf(executor);
  if (index >= 0) trustedExecutorRegistry.splice(index, 1);
}
