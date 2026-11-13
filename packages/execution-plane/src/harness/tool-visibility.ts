import type { CallCorrelationRecord } from '@keeco/harness';
import type { ToolSchema } from '@keeco/harness/runtime/types';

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

  project(schemas: ToolSchema[]) {
    return schemas.filter((schema) => this.names.has(schema.name));
  }
}
