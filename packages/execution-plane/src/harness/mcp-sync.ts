/**
 * list_tools ↔ DSH ToolRuntime dynamic sync (handoff B06).
 *
 * The installed MCP owner is the live authority on which components are
 * ready and which tools (with which schemas) they expose. This module
 * mirrors that authority into the harness generation's ToolRuntime:
 * re-syncing diffs the desired set against the registered set, so tool
 * additions register, schema changes re-register under a NEW capability
 * identity (the schema digest is the semantic version — old bindings never
 * silently point at new schemas, V90), and disconnects/withdrawals/
 * reconnects drop and rebuild registrations exactly as the owner's ready
 * set changes. Native execution resolves its calling Run in the shared
 * ledger and enters InstalledMcpOwner with that Run's sealed grant.
 */

import { createHash } from 'node:crypto';
import type { ToolDefinition } from '@keeco/harness/runtime/tools';
import type { NativeRunResolver } from './native-tool-bridge.js';
import { invocationOf } from '@keeco/agent-runtime';
import type { InstalledMcpReadyComponent } from '@keeco/protocol-mcp';
import {
  mcpRuntimeCapabilityStatement,
  standardMcpPluginKey,
  mapMcpOutcome,
  type InstalledMcpOwner
} from '@keeco/protocol-mcp';

/**
 * B06: MCP resources and prompts are NOT bridged. The runtime client
 * surface this process serves is tools-only (list_tools/tools/call); a
 * resource or prompt capability that appears in an installation's
 * declaration shows up nowhere in the DSH registry rather than being
 * faked as tools — explicit absence, never伪装.
 *
 * R08.6: these exports are PROJECTIONS — the authority is the structured
 * capability statement derived from the operations McpClientRuntime
 * actually implements (mcpRuntimeCapabilityStatement), surfaced as a
 * structured result through the public MCP entry, not independent
 * constants.
 */
const FEATURE_STATEMENT = mcpRuntimeCapabilityStatement();
const resourcesFeature = FEATURE_STATEMENT.features.find((entry) => entry.feature === 'resources');
export const MCP_RESOURCES_PROMPTS_SUPPORT: 'supported' | 'unsupported' =
  resourcesFeature?.support === 'supported' ? 'supported' : 'unsupported';
export const MCP_RESOURCES_PROMPTS_REASON =
  resourcesFeature?.reason ??
  'the installed MCP runtime serves tools only; resources and prompts are not bridged and are not advertised as tools';

/** The live view this sync polls — ImplementedMcpOwner.readyComponents(). */
export interface McpReadyComponentsView {
  readyComponents(): readonly InstalledMcpReadyComponent[];
}

export interface McpDshSyncOptions {
  readonly owner: McpReadyComponentsView;
  /** The harness registration entry (HarnessBootstrap.registerNativeToolDefinitions). */
  readonly register: (definitions: readonly ToolDefinition[]) => () => void;
  /** Re-sync interval; the owner has no push events, polling is the honest trigger. */
  readonly pollMs?: number;
  /** Same ledger resolver as native tools; omission remains fail-closed. */
  readonly runFor?: NativeRunResolver;
}

interface RegisteredTool {
  readonly key: string;
  readonly digest: string;
  readonly dispose: () => void;
}

/** Digest over the tool's identity-bearing wire shape = its capability identity. */
export function mcpToolIdentity(tool: {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: Record<string, unknown>;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        ...(tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {})
      })
    )
    .digest('hex')
    .slice(0, 32);
}

function definitionFor(
  options: McpDshSyncOptions,
  component: InstalledMcpReadyComponent,
  tool: {
    readonly name: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
  }
): ToolDefinition {
  return {
    name: `mcp.${component.packageKey}.${component.componentId}.${tool.name}`,
    executionPin: {
      capability: `plugin.${standardMcpPluginKey(component.packageKey, component.componentId)}`,
      operation: tool.name
    },
    sideEffect: 'external-unknown',
    description: tool.description,
    parameters: {
      ...tool.inputSchema,
      additionalProperties: false
    },
    output: {
      schema: { type: 'object' } as ToolDefinition['output']['schema'],
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: safeText(value) }]
    },
    // External effects of every remote tools/call are unobservable-terminal
    // (external-unknown semantics live in the receipt path); concurrency
    // stays exclusive (C07.4/C07.11).
    async execute(args, exec) {
      if (!options.runFor || !('call' in options.owner))
        throw new Error('mcp_native_context_required');
      const run = await options.runFor({
        toolName: exec.name,
        args: args as Record<string, unknown>,
        signal: exec.signal,
        runtimeSessionId: exec.agent?.id ?? null,
        callId: exec.callId
      });
      const capability = `plugin.${standardMcpPluginKey(component.packageKey, component.componentId)}`;
      const pinned = run.binding?.tools.find((candidate) => candidate.capability === capability);
      const installation = pinned?.plugin;
      if (
        !pinned ||
        !installation ||
        !pinned.operations.includes(tool.name) ||
        installation.installationId !== component.installationId ||
        installation.packageKey !== component.packageKey ||
        installation.packageDigest !== component.packageDigest ||
        installation.installationControlVersion !== component.controlVersion
      )
        throw new Error('mcp_tool_not_bound');
      const provider = installation.provider;
      if (
        !provider ||
        provider.kind !== 'package' ||
        provider.protocol !== 'mcp' ||
        provider.sourceId !== installation.installationId ||
        provider.sourceRevisionId !== component.componentId ||
        run.tenantId !== component.tenantId
      )
        throw new Error('mcp_provider_pin_mismatch');
      const live = options.owner
        .readyComponents()
        .find(
          (candidate) =>
            candidate.installationId === component.installationId &&
            candidate.componentId === component.componentId &&
            candidate.controlVersion === component.controlVersion
        );
      const current = live?.tools.find((candidate) => candidate.name === tool.name);
      if (!current || mcpToolIdentity(current) !== mcpToolIdentity(tool))
        throw new Error('mcp_tool_schema_changed');
      const invocation = invocationOf(
        {
          run,
          call: {
            id: `tool:${exec.callId}`,
            input: {},
            generation: run.leaseGeneration,
            idempotencyKey: `tool:${run.id}:${exec.callId}`
          },
          command: { capabilityId: capability }
        },
        { id: `tool:${run.id}:${exec.callId}`, generation: run.leaseGeneration }
      );
      const outcome = await (options.owner as InstalledMcpOwner).call(
        invocation,
        component.componentId,
        tool.name,
        args as Record<string, unknown>,
        exec.signal
      );
      const result = mapMcpOutcome(outcome);
      if (outcome.record.state !== 'succeeded' && outcome.record.state !== 'tool-error')
        throw Object.assign(new Error('external side effect state unknown'), {
          code: 'EXTERNAL_UNKNOWN',
          detail: result
        });
      if (outcome.record.state === 'tool-error')
        throw Object.assign(new Error('mcp_tool_error'), { detail: result });
      return result;
    }
  };
}

/**
 * Start the sync. Every registration's capability identity is the tool's
 * schema digest; a changed schema produces a changed identity and a fresh
 * registration while the old one is disposed — schema drift can never leave
 * stale bindings executable (V90).
 */
export function startMcpDshToolSync(options: McpDshSyncOptions): {
  /** Resync now (also called by the interval). */
  resync(): void;
  stop(): void;
  readonly registeredCount: number;
} {
  const registered = new Map<string, RegisteredTool>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  const resync = (): void => {
    if (stopped) return;
    // Same ambiguity rule as the executor: a tool name two ready components
    // of one package expose is excluded, not guessed.
    const desired = new Map<
      string,
      {
        digest: string;
        component: InstalledMcpReadyComponent;
        tool: { name: string; description: string; inputSchema: Record<string, unknown> };
      }
    >();
    const perComponentCounts = new Map<string, Map<string, number>>();
    for (const component of options.owner.readyComponents()) {
      for (const tool of component.tools) {
        const key = `mcp.${component.packageKey}.${component.componentId}.${tool.name}`;
        if (desired.has(key)) continue;
        let counts = perComponentCounts.get(component.installationId);
        if (!counts) {
          counts = new Map();
          perComponentCounts.set(component.installationId, counts);
        }
        counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
        desired.set(key, {
          digest: mcpToolIdentity(tool),
          component,
          tool
        });
      }
    }
    for (const [installation, counts] of perComponentCounts)
      for (const [name, count] of counts)
        if (count > 1)
          for (const [key, entry] of desired)
            if (entry.component.installationId === installation && entry.tool.name === name)
              desired.delete(key);
    // Dispose everything removed or identity-changed.
    for (const [key, existing] of registered) {
      const next = desired.get(key);
      if (next && next.digest === existing.digest) continue;
      existing.dispose();
      registered.delete(key);
    }
    // Register the new and identity-changed.
    for (const [key, next] of desired) {
      if (registered.has(key)) continue;
      const dispose = options.register([definitionFor(options, next.component, next.tool)]);
      registered.set(key, { key, digest: next.digest, dispose });
    }
  };
  resync();
  const interval = options.pollMs ?? 5_000;
  if (interval > 0) {
    timer = setInterval(() => resync(), interval);
    timer.unref?.();
  }
  return {
    resync,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      for (const existing of registered.values()) existing.dispose();
      registered.clear();
    },
    get registeredCount() {
      return registered.size;
    }
  };
}

function safeText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '(unserializable result)';
  }
}
