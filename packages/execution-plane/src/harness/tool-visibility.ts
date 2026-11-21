import type { CallCorrelationRecord } from '@keeco/harness';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import type { ExecutionBinding } from '@keeco/agent-runtime';
import type { ToolSchema } from '@keeco/harness/runtime/types';

type DiscoveryFilter = (
  runId: string,
  names: readonly string[],
  catalog?: readonly SessionCatalogSummary[]
) => Promise<ReadonlySet<string>>;

// Registration can copy definition metadata; the trusted implementation itself
// keeps its identity. A shadowing tool with the same name acquires no authority.
type InitialTools = (runId: string) => Promise<readonly string[]>;
const sessionInitialTools = new WeakMap<ToolDefinition['execute'], InitialTools>();
export function registerSessionInitialTools(tool: ToolDefinition, read: InitialTools) {
  sessionInitialTools.set(tool.execute, read);
}
export async function initialToolsForSession(tool: ToolDefinition | undefined, runId: string) {
  const read = tool && sessionInitialTools.get(tool.execute);
  return read ? read(runId).catch(() => []) : [];
}
const discoveryFilters = new WeakMap<ToolDefinition['execute'], DiscoveryFilter>();
export function hasDiscoveryFilter(tool: ToolDefinition | undefined): boolean {
  return !!tool && discoveryFilters.has(tool.execute);
}
export function registerDiscoveryFilter(tool: ToolDefinition, filter: DiscoveryFilter): void {
  discoveryFilters.set(tool.execute, filter);
}

export interface SessionCatalogSummary {
  kind: 'skill' | 'agent';
  file?: { path: string; expectedVersion: number };
  id: string;
  name: string;
  description: string;
  digest: string;
}
type CatalogReader = (runId: string) => Promise<SessionCatalogSummary[]>;
const catalogReaders = new WeakMap<ToolDefinition['execute'], CatalogReader>();
export function registerRuntimeCatalog(tool: ToolDefinition, read: CatalogReader) {
  catalogReaders.set(tool.execute, read);
}
export async function currentRuntimeCatalog(
  tool: ToolDefinition | undefined,
  runId: string,
  binding: ExecutionBinding
) {
  const read = tool && catalogReaders.get(tool.execute);
  if (!read || (!binding.catalogCandidates?.length && !binding.workspaceSkillDiscovery)) return [];
  const candidates = new Map(
    (binding.catalogCandidates ?? []).map((c) => [JSON.stringify([c.kind, c.id]), c.digest])
  );
  return (await read(runId)).filter((c) =>
    c.file
      ? binding.workspaceSkillDiscovery && c.kind === 'skill'
      : candidates.get(JSON.stringify([c.kind, c.id])) === c.digest
  );
}
/** Recheck historical callable names against this registration, execution binding
 * and current discovery policy. Fixed operations use their callable alias for
 * discovery and their capability/operation pair for the binding check. */
export async function discoverContinuedTools(
  names: readonly string[],
  binding: ExecutionBinding,
  runId: string,
  lookup: (name: string) => ToolDefinition | undefined,
  signal?: AbortSignal,
  catalog?: readonly SessionCatalogSummary[]
): Promise<ReadonlySet<string>> {
  const discovery = lookup('tools.load');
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
    const allowed = candidates.length
      ? await filter(runId, candidates, catalog)
      : new Set<string>();
    signal?.throwIfAborted();
    return new Set(candidates.filter((name) => allowed.has(name)));
  } catch {
    signal?.throwIfAborted();
    return new Set();
  }
}

/** Visibility only: dispatch continues to enforce the sealed capability binding. */
export class NativeToolVisibility {
  private readonly names = new Set<string>();
  private readonly core = new Set([
    'tools.load',
    'catalog.search',
    'agent.result',
    'session.evidence.read',
    'agent.plan',
    'agent.finish',
    'session.question'
  ]);

  private readonly exactLookups = new Map<string, string>();

  constructor(initialTools: readonly string[] = []) {
    for (const name of initialTools) this.names.add(name);
  }

  loadedTools() {
    return this.names.values();
  }

  includes(name: string) {
    return this.names.has(name);
  }

  observe(
    capability: string | undefined,
    operation: string | undefined,
    result: unknown,
    callId?: string
  ) {
    if (
      capability !== 'tools.load' ||
      operation !== undefined ||
      !result ||
      typeof result !== 'object'
    )
      return;
    const value = result as { toolDiscovery?: unknown; loadedTools?: unknown; nextTool?: unknown };
    if (value.toolDiscovery !== 'catalog-v2' || !Array.isArray(value.loadedTools)) return;
    if (
      callId &&
      typeof value.nextTool === 'string' &&
      value.loadedTools.length === 1 &&
      value.loadedTools[0] === value.nextTool
    )
      this.exactLookups.set(callId, value.nextTool);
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
        result.value,
        call.callId.replace(/^tool:/, '')
      );
    }
  }

  project(schemas: ToolSchema[], continued?: ReadonlySet<string>, previousCall?: string) {
    const visible = schemas.filter(
      (schema) =>
        this.core.has(schema.name) || this.names.has(schema.name) || continued?.has(schema.name)
    );
    const ready = previousCall && this.exactLookups.get(previousCall);
    // For the single decision immediately after an exact hit, offer the requested
    // operation directly. New input, ordinary work and retraction restore search.
    return ready && visible.some((schema) => schema.name === ready)
      ? visible.filter((schema) => schema.name !== 'tools.load')
      : visible;
  }
}
