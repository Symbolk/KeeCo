import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { SystemPrompt } from '@keeco/harness/runtime/context';
import { ToolRuntime } from '@keeco/harness/runtime/tools';
import type { ExecutionBinding, ExecutionTarget } from '@keeco/agent-runtime';
import type { StandardResourceContext } from '@keeco/plugin-platform';
import { sessionPluginComposition } from '@keeco/execution-plane';
import {
  DATA_INITIAL_TOOLS,
  dataChatCapabilities,
  dataChatEntry,
  dataChatRegistration
} from '@keeco/plugins/builtin/data';
import { NativeToolVisibility } from '../packages/execution-plane/src/harness/tool-visibility.js';

// Real Cordis composition and tool projection; no model or dispatch implementation is substituted.
it.each([false, true])(
  'defaults to four governed data tools and keeps advanced discovery scoped (narrow=%s)',
  async (narrow) => {
    const ctx = new Context();
    const context = {
      installationId: newEntityId(),
      revisionDigest: 'sha256:' + 'a'.repeat(64)
    } as StandardResourceContext;
    const requested = dataChatCapabilities.map((capability) => capability.id);
    const granted = narrow ? ['data.ingest', 'data.read', 'data.sql'] : requested;
    const entry = dataChatEntry(context, requested);
    const binding = {
      bindingId: newEntityId(),
      pluginComposition: [entry],
      tools: granted.map((capability) => ({
        capability,
        capabilityVersion: '1.0.0',
        operations: [],
        plugin: null,
        cordis: {
          sourceNamespace: 'keeco-data',
          packageKey: 'keeco-data',
          version: entry.version,
          selectionOperations: requested
        }
      }))
    } as unknown as ExecutionBinding;
    const target: ExecutionTarget = {
      id: 'data-surface',
      kind: 'local-trusted',
      trusted: true,
      canExecute: (id) => requested.includes(id),
      describeCapability: (id) =>
        dataChatCapabilities.find((capability) => capability.id === id) ?? null,
      execute: async () => {
        throw new Error('Metadata-only test must not dispatch');
      }
    };
    try {
      await ctx.plugin(SystemPrompt);
      await ctx.plugin(ToolRuntime);
      const adapters = await sessionPluginComposition(
        binding,
        [target],
        async () => {
          throw new Error('Metadata-only test must not resolve a run');
        },
        async (selection) => dataChatRegistration(selection)
      );
      for (const adapter of adapters) await ctx.plugin(adapter);
      const definitions = ctx.tools.definitions();
      const initial = definitions.filter((tool) => tool.initiallyVisible).map((tool) => tool.name);
      expect(initial.sort()).toEqual(
        DATA_INITIAL_TOOLS.filter((name) => granted.includes(name))
          .slice()
          .sort()
      );
      const visibility = new NativeToolVisibility(initial);
      const schemas = ctx.tools.schemas();
      expect(
        visibility
          .project(schemas)
          .map((tool) => tool.name)
          .sort()
      ).toEqual(initial.sort());
      expect(schemas.find((tool) => tool.name === 'data.sql')).toBeTruthy();
      expect(schemas.every((tool) => !Object.hasOwn(tool, 'initiallyVisible'))).toBe(true);
      visibility.observe('agent.capabilities', undefined, {
        toolDiscovery: 'search-v1',
        loadedTools: ['data.sql', 'ungranted.tool']
      });
      expect(
        visibility
          .project(schemas)
          .map((tool) => tool.name)
          .sort()
      ).toEqual([...initial, 'data.sql'].sort());
    } finally {
      await ctx.fiber.dispose();
    }
  }
);
