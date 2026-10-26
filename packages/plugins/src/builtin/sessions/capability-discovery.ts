import { z } from 'zod';
import type { RunRecord, ToolCapability } from '@keeco/agent-runtime';
import type { BuiltinToolContribution } from '../types.js';
import { searchToolCatalog } from './discovery.js';

export interface CapabilityDiscoveryCatalog {
  describeCapability(id: string): ToolCapability | null;
  filterDiscoverable?(run: RunRecord, ids: readonly string[]): Promise<ReadonlySet<string>>;
  unavailableReason?(run: RunRecord, id: string): string | undefined;
}

/** Shared discovery surface; only declared and currently discoverable capabilities are returned. */
export function capabilityDiscoveryTool(authority: CapabilityDiscoveryCatalog): BuiltinToolContribution {
  return {
      id: 'agent.capabilities',
      description:
        'Search currently available tools by Chinese or English purpose keywords in names, descriptions and parameters using query, or discover exact tool names using names. Matching full definitions become available on the next model turn; no separate load call is needed. Search for the capabilities needed for the task together. No arguments lists the available names and versions without loading all definitions. Ordinary conversation needs no tools. Discovery covers KeeCo built-in capabilities and installed plugins through the same tool registry. Choose operations by the task, not by whether they are built-in or supplied by a plugin. If a plugin is enabled, updated or withdrawn during a task, discover its current operations again before retrying an unavailable tool. Do not ask users to remove and reselect a plugin to refresh its version. When multiple installations expose the same operation, KeeCo selects the instance and parameters from the current task binding and user authority. Do not supply an installation ID in business arguments or switch instances to bypass a denial; started tasks retain their binding. Discovery does not execute work or grant permission. An allowed operation still obeys resource access and plugin installation restrictions; do not try another tool to bypass a denial.',
      schema: z
        .strictObject({
          query: z.string().trim().min(1).max(500).optional(),
          names: z.array(z.string().min(1)).min(1).max(20).optional(),
          limit: z.number().int().min(1).max(20).optional()
        })
        .refine((input) => !(input.query && input.names), {
          message: 'Use query or names, not both.'
        }),
      async run(input, run, _signal, dispatch) {
        if (input['query'] || input['names']) {
          const allowed = new Set(run.binding!.tools.map((tool) => tool.capability));
          const catalog = (
            dispatch?.toolCatalog ??
            run.binding!.tools.map((tool) => {
              const definition = authority.describeCapability(tool.capability);
              return {
                id: tool.capability,
                capabilityId: tool.capability,
                description: definition?.description ?? JSON.stringify(tool.display ?? {}),
                ...(definition?.inputSchema ? { inputSchema: definition.inputSchema } : {})
              };
            })
          ).filter((tool) => allowed.has(tool.capabilityId ?? tool.id));
          const available = await authority.filterDiscoverable?.(
            run,
            catalog.map((tool) => tool.id)
          );
          _signal?.throwIfAborted();
          if (available && Array.isArray(input['names'])) {
            const boundNames = new Set(catalog.map((tool) => tool.id));
            for (const name of input['names'] as string[]) {
              if (!boundNames.has(name) || available.has(name)) continue;
              const reason = authority.unavailableReason?.(run, name);
              if (reason) throw new Error(`Tool unavailable: ${name}. ${reason}`);
            }
          }
          return searchToolCatalog(
            available ? catalog.filter((tool) => available.has(tool.id)) : catalog,
            {
              ...(typeof input['query'] === 'string' ? { query: input['query'] } : {}),
              ...(Array.isArray(input['names']) ? { names: input['names'] as string[] } : {}),
              ...(typeof input['limit'] === 'number' ? { limit: input['limit'] } : {})
            }
          );
        }
        const available = await authority.filterDiscoverable?.(
          run,
          run.binding!.tools.map((tool) => tool.capability)
        );
        _signal?.throwIfAborted();
        return {
          tools: run
            .binding!.tools.filter((tool) => !available || available.has(tool.capability))
            .map(({ capability, capabilityVersion }) => ({
              id: capability,
              version: capabilityVersion
            }))
        };
      }
    };
}
