import type { Context } from '@keeco/cordis';
import { pluginContractOf, pluginEntryOf } from '@keeco/contracts';
import type { BuiltinToolContribution } from './types.js';

/** Bind handlers and their registrations to the same Cordis fiber. */
export function ownBuiltinTools(
  ctx: Context,
  tools: readonly BuiltinToolContribution[]
): readonly BuiltinToolContribution[] {
  let active = true;
  const controller = new AbortController();
  const disposers = new Set<() => void>();
  const jobs = new Set<Promise<unknown>>();
  const lifecycle = {
    get active() {
      return active;
    },
    onDispose(dispose: () => void) {
      if (!active) {
        dispose();
        return () => {};
      }
      disposers.add(dispose);
      return () => {
        disposers.delete(dispose);
      };
    }
  };
  ctx.effect(() => async () => {
    active = false;
    controller.abort(new Error('builtin_plugin_disposed'));
    const failures: unknown[] = [];
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (error) {
        failures.push(error);
      }
    }
    disposers.clear();
    await Promise.allSettled([...jobs]);
    if (failures.length) throw new AggregateError(failures, 'builtin_tool_cleanup_failed');
  });
  const declaration = pluginContractOf(ctx.fiber);
  const entry = pluginEntryOf(ctx.fiber)?.options.id;
  const activities = new Map(
    declaration?.specVersion === '1.1'
      ? declaration.capabilities.flatMap((capability) =>
          capability.entry === entry && capability.activity
            ? [[capability.id, capability.activity] as const]
            : []
        )
      : []
  );
  return tools.map((tool) => ({
    ...tool,
    ...(activities.has(tool.id) ? { activity: activities.get(tool.id)! } : {}),
    lifecycle,
    async run(args, run, signal, dispatch) {
      if (!active) throw new Error('builtin_plugin_disposed');
      const effective = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const job = Promise.resolve().then(async () => {
        effective.throwIfAborted();
        const result = await tool.run(args, run, effective, dispatch);
        effective.throwIfAborted();
        return result;
      });
      jobs.add(job);
      try {
        return await job;
      } finally {
        jobs.delete(job);
      }
    }
  }));
}
