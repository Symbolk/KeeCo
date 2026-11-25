import { z } from 'zod';
import {
  sessionCatalogQuery,
  type SessionCatalogQuery,
  type SessionCatalogItem,
  type SessionCatalogResult
} from '@keeco/contracts';
import type { RunRecord, ToolCapability } from '@keeco/agent-runtime';
import type { BuiltinToolContribution } from '../types.js';
import { searchToolCatalog } from './discovery.js';

export interface CapabilityDiscoveryCatalog {
  searchAssets?(
    run: RunRecord,
    query: SessionCatalogQuery
  ): Promise<SessionCatalogResult | undefined>;
  liveSessionAssets?(run: RunRecord): Promise<
    | readonly {
        kind: 'agent' | 'skill';
        id: string;
        name: string;
        description: string;
        file?: { path: string; expectedVersion: number };
      }[]
    | undefined
  >;
  describeCapability(id: string): ToolCapability | null;
  filterDiscoverable?(run: RunRecord, ids: readonly string[]): Promise<ReadonlySet<string>>;
  unavailableReason?(run: RunRecord, id: string): string | undefined;
}

const maxLoadNames = 20;

/** Visible products are descriptive, including products outside this Run's authority. */
export function productCatalogTool(authority: CapabilityDiscoveryCatalog): BuiltinToolContribution {
  return {
    id: 'catalog.search',
    description:
      'Find visible plugins, skills, MCP connections or agents by name or purpose. Use source=market for installable products. Return the host-provided setup link when needed. Results provide no execution authority.',
    sideEffect: 'none',
    schema: sessionCatalogQuery,
    async run(input, run, signal, dispatch) {
      const query = sessionCatalogQuery.parse(input);
      const result = await authority.searchAssets?.(run, query);
      signal?.throwIfAborted();
      if (!result) return { items: [], hasMore: false, unavailableSources: ['catalog'] };
      const pins = run.binding?.tools ?? [];
      const tools =
        dispatch?.toolCatalog ??
        pins.map((p) => ({ id: p.capability, capabilityId: p.capability }));
      const visible = await authority.filterDiscoverable?.(
        run,
        tools.map((t) => t.id)
      );
      signal?.throwIfAborted();
      const permitted = tools.filter((t) => !visible || visible.has(t.id));
      const live = query.source === 'host' ? await authority.liveSessionAssets?.(run) : undefined;
      const items = [...result.items];
      const terms = query.query?.toLocaleLowerCase().split(/\s+/) ?? [];
      for (const row of live ?? []) {
        if (
          (query.kind && row.kind !== query.kind) ||
          items.some((item) => item.id === row.id && item.kind === row.kind)
        )
          continue;
        if (
          !terms.every((term) =>
            [row.id, row.name, row.description].join(' ').toLocaleLowerCase().includes(term)
          )
        )
          continue;
        items.push({
          kind: row.kind,
          id: row.id,
          name: row.name,
          description: row.description,
          status: 'ready',
          url: row.file
            ? '/session/' + encodeURIComponent(run.input.sessionContext!.sessionId)
            : '/market/' + (row.kind === 'agent' ? 'agents' : 'skills')
        });
      }
      return {
        ...result,
        hasMore: result.hasMore || items.length > query.limit,
        items: items
          .slice(0, query.limit)
          .map(({ providerKey, nativeOperations, ...item }): SessionCatalogItem => {
            if (item.status !== 'ready') return item;
            const current = live?.find((row) => row.kind === item.kind && row.id === item.id);
            if (current?.file && permitted.some((t) => t.id === 'project.files.read'))
              return { ...item, use: { tool: 'project.files.read', arguments: current.file } };
            const target =
              (!live || !!current) &&
              run.binding?.catalogCandidates?.some((c) => c.kind === item.kind && c.id === item.id);
            if (
              target &&
              item.kind === 'skill' &&
              permitted.some((t) => (t.capabilityId ?? t.id) === 'skill.read')
            )
              return { ...item, use: { tool: 'skill.read', name: item.id } };
            if (target && permitted.some((t) => (t.capabilityId ?? t.id) === 'catalog.consult'))
              return { ...item, use: { tool: 'catalog.consult' } };
            const operations = permitted
              .filter((t) => {
                const id = t.capabilityId ?? t.id;
                const pin = pins.find((p) => p.capability === id);
                if (!pin) return false;
                if (item.kind === 'agent') return pin.applicationAgent === item.id;
                if (item.kind !== 'plugin' && item.kind !== 'mcp') return false;
                const installationId =
                  pin.sessionPlugin && 'installationId' in pin.sessionPlugin
                    ? pin.sessionPlugin.installationId
                    : pin.plugin?.installationId;
                // Discovering a sibling installation of the same package must
                // never recommend a different account's sealed operation.
                if (installationId) return installationId === item.id;
                return (
                  providerKey &&
                  (pin.cordis?.packageKey === providerKey ||
                    pin.sessionPluginProduct?.packageKey === providerKey ||
                    nativeOperations?.includes(id))
                );
              })
              .map((t) => t.id);
            if (!operations.length) return item;
            const load = (offset: number) => ({
              tool: 'tools.load' as const,
              names: operations.slice(offset, offset + maxLoadNames)
            });
            const additionalUses = [];
            for (let offset = maxLoadNames; offset < operations.length; offset += maxLoadNames)
              additionalUses.push(load(offset));
            return { ...item, use: load(0), ...(additionalUses.length ? { additionalUses } : {}) };
          })
      };
    }
  };
}

/** Load callable schemas from the host-verified execution binding. */
export function capabilityDiscoveryTool(
  authority: CapabilityDiscoveryCatalog,
  previouslyLoaded?: (runId: string) => Promise<string[]> | undefined,
  moduleForCapability?: (id: string) => string | undefined
): BuiltinToolContribution {
  return {
    id: 'tools.load',
    sideEffect: 'none',
    streamingRead: true,
    description:
      'Load callable operations for the next step. Pass names for exact tool names or query for a missing capability. Use overview to list modules or module alone to list operation names. Call a loaded tool to perform the work. For products, skills and installation status use catalog.search.',
    schema: z.strictObject({
      overview: z.boolean().optional(),
      module: z.string().trim().min(1).max(256).optional(),
      query: z.string().trim().min(1).max(500).optional(),
      names: z.array(z.string().min(1)).min(1).max(maxLoadNames).optional(),
      limit: z.number().int().min(1).max(20).optional()
    }),
    async run(input, run, _signal, dispatch) {
      if (input['query'] || input['names'] || input['overview'] || input['module']) {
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
        const visible = available ? catalog.filter((tool) => available.has(tool.id)) : catalog;
        const pins = new Map(run.binding!.tools.map((tool) => [tool.capability, tool]));
        const owner = (tool: (typeof catalog)[number]) => {
          const id = tool.capabilityId ?? tool.id;
          const pin = pins.get(id);
          return (
            moduleForCapability?.(id) ??
            pin?.cordis?.packageKey ??
            pin?.plugin?.provider?.protocol ??
            id.split('.')[0]!
          );
        };
        if (input['overview']) {
          const counts = new Map<string, number>();
          for (const tool of visible) {
            const module = owner(tool);
            counts.set(module, (counts.get(module) ?? 0) + 1);
          }
          return {
            modules: [...counts]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([module, operations]) => ({ module, operations }))
          };
        }
        const candidates = input['module']
          ? visible.filter((tool) => owner(tool) === input['module'])
          : visible;
        if (input['module'] && !input['query'] && !input['names'])
          return { module: input['module'], operations: candidates.map((tool) => tool.id) };
        if (available && Array.isArray(input['names'])) {
          const boundNames = new Set(catalog.map((tool) => tool.id));
          for (const name of input['names'] as string[]) {
            if (!boundNames.has(name) || available.has(name)) continue;
            const reason = authority.unavailableReason?.(run, name);
            if (reason) throw new Error(`Tool unavailable: ${name}. ${reason}`);
          }
        }
        const found = searchToolCatalog(candidates, {
          ...(typeof input['query'] === 'string' ? { query: input['query'] } : {}),
          ...(Array.isArray(input['names']) ? { names: input['names'] as string[] } : {}),
          ...(typeof input['limit'] === 'number' ? { limit: input['limit'] } : {})
        });
        if (!found.loadedTools.length)
          return {
            ...found,
            nextAction:
              'No matching operation is loaded. Continue with the supplied material or equivalent authorized general tools. If the outcome requires a missing operation, check compatible catalog products and their setup state.'
          };
        const single = found.loadedTools.length === 1 ? found.loadedTools[0] : undefined;
        const query =
          typeof input['query'] === 'string' ? input['query'].trim().toLowerCase() : undefined;
        if (
          single &&
          (Array.isArray(input['names']) ||
            single.toLowerCase() === query ||
            query?.match(/[\p{L}\p{N}]+/gu)?.includes(single.toLowerCase().split('.').at(-1)!))
        )
          return { ...found, nextTool: single, nextAction: 'Use this loaded operation directly.' };
        const driver = run.driverState;
        const known =
          run.executionKind === 'harness'
            ? await previouslyLoaded?.(run.id)?.catch(() => undefined)
            : driver &&
                typeof driver === 'object' &&
                'discoveredTools' in driver &&
                Array.isArray(driver.discoveredTools)
              ? driver.discoveredTools
              : undefined;
        _signal?.throwIfAborted();
        if (known && found.loadedTools.every((name) => known.includes(name)))
          return {
            ...found,
            nextAction:
              'These definitions were already loaded. Use the matching operation now. Search again only for a specific missing capability.'
          };
        if (single && found.hasMore)
          return {
            ...found,
            nextAction: 'The matching operation is loaded. Additional matches are optional.'
          };
        return { ...found };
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
