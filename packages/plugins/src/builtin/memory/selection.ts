import type { Plugin } from '@keeco/cordis';
import type {
  AgentContextContributor,
  AgentContextService,
  AgentReferenceRequest
} from '@keeco/agent-context';
import { ReferenceMaterialChangedError } from '@keeco/agent-runtime/portable';
import {
  contextPolicyPlugin,
  DEFAULT_CONTEXT_SELECTION,
  sealModelDispatchInput,
  type ContextPolicyService,
  type StrategyPin
} from '@keeco/harness';
import { parseResourceMemoryMaterials } from '@keeco/memory/portable';
import { readAgentMemory, type AgentMemorySource, type AgentMemoryContexts } from './context.js';

export interface MemorySelectionOptions {
  readonly memory: AgentMemorySource;
  readonly contexts?: AgentMemoryContexts;
  readonly maxBytes?: number;
  readonly policy?: StrategyPin;
  /** Trusted host derives task intent; memory storage remains independent of the run ledger. */
  readonly queryFor?: (request: AgentReferenceRequest) => Promise<string>;
}
const keyOf = (source: { provider: string; resourceType: string; id: string; part: string }) =>
  JSON.stringify([source.provider, source.resourceType, source.id, source.part]);
const sourceDigest = (value: unknown) =>
  sealModelDispatchInput({ memorySources: value }).requestDigest;

/** Selection reads through the original owner on both assembly and dispatch.
 * The trace belongs to the authorized reference snapshot, not a second memory store. */
export function selectingMemoryContributor(
  selection: Pick<ContextPolicyService, 'select'>,
  options: MemorySelectionOptions
): AgentContextContributor {
  const policy = Object.freeze({ ...(options.policy ?? DEFAULT_CONTEXT_SELECTION) });
  const read = async (request: AgentReferenceRequest) => {
    const text = await readAgentMemory(options.memory, request, options.contexts);
    return text === null ? null : parseResourceMemoryMaterials(JSON.parse(text));
  };
  return {
    id: 'keeco.core-memory',
    version: '3',
    order: -100,
    async contribute(request) {
      const original = await read(request);
      if (!original) return null;
      const query = (await options.queryFor?.(request)) ?? '';
      const materials = original.materials.map((m) => ({
        key: keyOf(m.source),
        revision: m.source.revision,
        digest: m.source.digest,
        text: m.text
      }));
      const chosen = await selection.select(
        {
          query,
          materials,
          maxBytes:
            options.maxBytes ??
            materials.reduce((sum, m) => sum + new TextEncoder().encode(m.text).byteLength, 0)
        },
        request.signal ?? new AbortController().signal,
        policy
      );
      const selected = new Set(chosen.selected);
      // Preserve the source order; ranking affects admission, not authority precedence.
      return JSON.stringify({
        ...original,
        materials: original.materials.filter((m) => selected.has(keyOf(m.source))),
        selection: {
          policy,
          inputDigest: chosen.receipt.inputDigest,
          sourceDigest: sourceDigest(original),
          queryDigest: sourceDigest(query),
          maxBytes: options.maxBytes ?? null,
          materials: chosen.materials
        }
      });
    },
    async validate(request, content) {
      const current = await read(request);
      if (!content && !current) return;
      const previous = content ? parseResourceMemoryMaterials(JSON.parse(content)) : null;
      const trace = previous?.selection;
      const query = (await options.queryFor?.(request)) ?? '';
      if (
        !trace ||
        !current ||
        trace.sourceDigest !== sourceDigest(current) ||
        trace.queryDigest !== sourceDigest(query) ||
        trace.policy.id !== policy.id ||
        trace.policy.version !== policy.version ||
        trace.maxBytes !== (options.maxBytes ?? null)
      )
        throw new ReferenceMaterialChangedError(
          'keeco.core-memory',
          'core_memory_selection_changed'
        );
      // Do not rerun a paid/nondeterministic selector during dispatch validation.
      const selected = new Set(
        trace.materials.filter((m) => m.disposition === 'selected').map((m) => m.key)
      );
      const expected = current.materials.filter((m) => selected.has(keyOf(m.source)));
      const materials = current.materials.map((m) => ({
        key: keyOf(m.source),
        revision: m.source.revision,
        digest: m.source.digest,
        text: m.text
      }));
      const maxBytes =
        options.maxBytes ??
        materials.reduce((sum, m) => sum + new TextEncoder().encode(m.text).byteLength, 0);
      if (
        expected.reduce((sum, m) => sum + new TextEncoder().encode(m.text).byteLength, 0) >
          maxBytes ||
        trace.inputDigest !==
          sealModelDispatchInput({ strategyInput: { query, materials, maxBytes } }).requestDigest
      )
        throw new Error('core_memory_selection_invalid');
      if (
        selected.size !== expected.length ||
        trace.materials.length !== current.materials.length ||
        new Set(trace.materials.map((m) => m.key)).size !== trace.materials.length ||
        current.materials.some(
          (m) =>
            !trace.materials.some(
              (entry) =>
                entry.key === keyOf(m.source) &&
                entry.revision === m.source.revision &&
                entry.digest === m.source.digest
            )
        )
      )
        throw new Error('core_memory_selection_invalid');
      if (
        sourceDigest(previous.materials) !== sourceDigest(expected) ||
        sourceDigest(previous.scope) !== sourceDigest(current.scope)
      )
        throw new Error('core_memory_selection_invalid');
      request.signal?.throwIfAborted();
    }
  };
}

export function createMemoryContextPlugin(
  options: MemorySelectionOptions & {
    readonly composer: Pick<AgentContextService, 'addContributor'>;
  }
): Plugin.Object {
  return {
    name: 'memory-context',
    async apply(ctx) {
      if (!ctx.get('contextPolicy')) await ctx.plugin(contextPolicyPlugin);
      await ctx.inject(['contextPolicy'], (scope) => {
        const selection = scope.contextPolicy;
        scope.effect(
          () => options.composer.addContributor(selectingMemoryContributor(selection, options)),
          'memory-context:selection'
        );
      });
    }
  };
}
