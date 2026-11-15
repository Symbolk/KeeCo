import type { CallCorrelationRecord } from '@keeco/harness';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import type { ExecutionBinding } from '@keeco/agent-runtime';
import type { ToolSchema } from '@keeco/harness/runtime/types';

type DiscoveryFilter = (runId: string, names: readonly string[]) => Promise<ReadonlySet<string>>;

// Registration can copy definition metadata; the trusted implementation itself
// keeps its identity. A shadowing tool with the same name acquires no authority.
const discoveryFilters = new WeakMap<ToolDefinition['execute'], DiscoveryFilter>();
export function registerDiscoveryFilter(tool: ToolDefinition, filter: DiscoveryFilter): void {
  discoveryFilters.set(tool.execute, filter);
}

/** Recheck historical callable names against this registration, execution binding
 * and current discovery policy. Fixed operations use their callable alias for
 * discovery and their capability/operation pair for the binding check. */
export async function discoverContinuedTools(
  names: readonly string[],
  binding: ExecutionBinding,
  runId: string,
  lookup: (name: string) => ToolDefinition | undefined,
  signal?: AbortSignal
): Promise<ReadonlySet<string>> {
  const discovery = lookup('agent.capabilities');
  const filter = discovery && discoveryFilters.get(discovery.execute);
  if (!filter || !names.length) return new Set();
  const candidates = names.filter((name) => {
    const pin = lookup(name)?.executionPin;
    return (
      pin &&
      binding.tools.some(
        (tool) =>
          tool.capability === pin.capability &&
          (pin.operation === undefined || tool.operations.includes(pin.operation))
      )
    );
  });
  try {
    const allowed = candidates.length ? await filter(runId, candidates) : new Set<string>();
    signal?.throwIfAborted();
    return new Set(candidates.filter((name) => allowed.has(name)));
  } catch {
    signal?.throwIfAborted();
    return new Set();
  }
}

/** Visibility only: dispatch continues to enforce the sealed capability binding. */
export class NativeToolVisibility {
  private readonly names = new Set([
    'agent.capabilities',
    'agent.result',
    'session.evidence.read',
    'agent.plan',
    'agent.finish',
    'session.question'
  ]);

  constructor(initialTools: readonly string[] = []) {
    for (const name of initialTools) this.names.add(name);
  }

  observe(capability: string | undefined, operation: string | undefined, result: unknown) {
    if (
      capability !== 'agent.capabilities' ||
      operation !== undefined ||
      !result ||
      typeof result !== 'object'
    )
      return;
    const value = result as { toolDiscovery?: unknown; loadedTools?: unknown };
    if (value.toolDiscovery !== 'search-v1' || !Array.isArray(value.loadedTools)) return;
    for (const name of value.loadedTools)
      if (typeof name === 'string' && name.length <= 256) this.names.add(name);
  }

  restore(calls: readonly CallCorrelationRecord[]) {
    for (const call of calls) {
      if (
        call.kind !== 'tool' ||
        call.intent?.notDispatched ||
        call.receipt?.outcome !== 'succeeded' ||
        call.receipt.toolResultVersion !== 'native-tool-result-v1'
      )
        continue;
      const result = call.receipt.result as { isError?: unknown; value?: unknown } | undefined;
      if (result?.isError !== false) continue;
      this.observe(
        call.intent?.executionPin?.capability,
        call.intent?.executionPin?.operation,
        result.value
      );
    }
  }

  project(schemas: ToolSchema[], continued?: ReadonlySet<string>) {
    return schemas.filter((schema) => this.names.has(schema.name) || continued?.has(schema.name));
  }
}
