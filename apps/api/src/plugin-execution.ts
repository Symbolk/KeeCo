/**
 * E01 round-6 / B03 — API ASSEMBLY adapter for the plugin execution 接点.
 * The target itself (trusted-context verification, per-call operation bound,
 * cancellation, pinned-epoch dispatch) lives in @keeco/agent-runtime's
 * execution domain (`execution/plugin-target.ts`) so an independent worker
 * imports the SAME rules; this module only owns what belongs to the
 * composition root: the LIVE registry of first-party executors.
 *
 * B03: the registry replaces the startup-copied executor array. Consumers
 * resolve at CALL time (`resolve`/`resolvePinned`); nothing snapshots the
 * list into a target at boot, so a registered executor answers its first
 * call the moment it registers, and a withdrawn executor stops answering
 * while calls pinned to its epoch keep the retired instance (I-03, I-07).
 */
export {
  LiveExecutorRegistry,
  PluginExecutionTarget,
  createPluginTarget,
  externalEffectUnknown,
  pluginCapabilityId,
  type PluginExternalUnknownResult,
  type PluginOperation,
  type PluginOperationContext,
  type PluginOperationExecutor,
  type PluginOperationExecutorResolver
} from '@keeco/agent-runtime';

import { LiveExecutorRegistry, type PluginOperationExecutor } from '@keeco/agent-runtime';

/**
 * The process's single first-party executor authority (E01 round-9
 * interface, made live). The API builds its execution target OVER this
 * registry — `canExecute`/`describeCapability`/`execute` all resolve through
 * it, so all three answer the same version of every capability. The registry
 * starts EMPTY at boot; absent executors leave `plugin.*` undeclared
 * (unknown_capability), never a success stand-in.
 *
 * Writers' contract (Office/MCP):
 * ```ts
 * const withdraw = registerTrustedPluginExecutor({
 *   pluginKey: 'office',            // → capability 'plugin.office'
 *   version: '<capability version the target will declare>',
 *   operations: [{ name: 'fs.write', sideEffect: 'external-unknown',
 *     handler: async (context) => { … return record | externalEffectUnknown(reason, detail) } }],
 *   inputSchema: { … }              // optional base schema; `operation` enum is merged
 * });
 * // owner unload: withdraw() — calls pinned to this epoch keep the instance
 * // until the owner drops it after its bound work settles.
 * ```
 * A plugin key has one LIVE executor owner in this registry, regardless of
 * version.
 */
const registry = new LiveExecutorRegistry();

/** The live first-party authority; the composition root's target resolves through it. */
export const trustedPluginExecutorRegistry: LiveExecutorRegistry = registry;

/** Snapshot of the CURRENT registrations for read-model projections. */
export function trustedPluginExecutors(): readonly PluginOperationExecutor[] {
  return registry.list();
}

/** The epoch callers seal into new bindings. */
export function trustedExecutorEpoch(): number {
  return registry.snapshotEpoch;
}

/**
 * Register the live owner for a plugin key; returns the withdraw handle.
 * Withdrawal retires the instance: new calls stop seeing it, calls sealed to
 * its epoch keep it (B03).
 */
export function registerTrustedPluginExecutor(executor: PluginOperationExecutor): () => void {
  const withdraw = registry.register(executor);
  withdrawHandles.set(executor, withdraw);
  return () => {
    withdrawHandles.delete(executor);
    withdraw();
  };
}

/** Drop a retired instance once nothing bound to its epoch remains. */
export function dropRetiredTrustedPluginExecutor(executor: PluginOperationExecutor): void {
  registry.drop(executor.pluginKey, executor);
}

/**
 * Live withdraw handles by executor instance — the registry's register()
 * returns the handle; this map lets the compat API reach it.
 */
const withdrawHandles = new Map<PluginOperationExecutor, () => void>();

/** @internal track the handle alongside registerTrustedPluginExecutor. */
export function registerTrustedPluginExecutorTracked(
  executor: PluginOperationExecutor
): () => void {
  const withdraw = registry.register(executor);
  withdrawHandles.set(executor, withdraw);
  return () => {
    withdrawHandles.delete(executor);
    withdraw();
  };
}

/**
 * B03 compatibility: withdraw the exact live instance from the registry
 * (pinned epochs keep the retired instance until explicitly dropped).
 */
export function unregisterTrustedPluginExecutorInstance(executor: PluginOperationExecutor): void {
  const withdraw = withdrawHandles.get(executor);
  if (withdraw) {
    withdrawHandles.delete(executor);
    withdraw();
    return;
  }
  registry.drop(executor.pluginKey, executor);
}
