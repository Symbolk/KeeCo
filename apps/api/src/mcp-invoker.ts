import {
  externalEffectUnknown,
  type PluginExternalUnknownResult,
  type PluginOperation,
  type PluginOperationContext,
  type PluginOperationExecutor
} from '@keeco/agent-runtime';
import type {
  InstalledMcpOwner,
  InstalledMcpReadyComponent,
  McpCallOutcome
} from '@keeco/protocol-mcp';

/**
 * P25d — the MCP adapter for the E01 plugin execution seam
 * (`agent-runtime/execution/plugin-target.ts`), mirroring `office-invoker.ts`.
 *
 * One executor serves one standard package key (`plugin.<packageKey>`). Its
 * operations are the tool names of the MCP components this process currently
 * serves for that package (approved tool allow-list ∩ live catalog), read live
 * from the owner so the declared surface never outlives a release. The model
 * controls only `arguments`; principal, installation pin, cancellation and the
 * attempt identity come from the core-sealed `PluginOperationContext` and are
 * passed to the owner as the `InvocationContext` + `AbortSignal` it re-authorizes
 * against on every call.
 *
 * Result mapping (persistent intent record → receipt):
 * - `succeeded` / `tool-error`: observed terminal results returned as a record;
 * - `refused`: nothing was sent — thrown, so the attempt fails;
 * - `unknown` (and any crash-recovered `sent`/`input-required`/`intended`):
 *   declared through `externalEffectUnknown` — never a succeeded receipt with the
 *   unknown state buried in its JSON.
 */

export interface McpExecutorOptions {
  /** The real InstalledMcpOwner wired into StandardPluginService as the mcp-server owner. */
  owner: InstalledMcpOwner;
  /** Standard package key; the executor answers capability `plugin.<pluginKey>`. */
  pluginKey: string;
  /** Capability version the target declares; defaults to '1.0.0'. */
  version?: string;
  description?: string;
}

export interface McpExecutorRuntime {
  /** Register this in the composition root's trusted executor list. */
  executor: PluginOperationExecutor;
  owner: InstalledMcpOwner;
  /** Startup: re-verify and resume bindings a previous process suspended cleanly. */
  resume(): ReturnType<InstalledMcpOwner['resumeSuspended']>;
  /** Owned resource: suspends every served binding after confirming its IO closed. */
  close(): Promise<void>;
}

const ARGUMENTS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    arguments: {
      type: 'object',
      description:
        'Arguments for the MCP tool named by `operation`; validated against that tool input schema.'
    }
  },
  required: ['arguments']
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refuse(code: string): never {
  throw new Error(code);
}

/**
 * Structural check for the MCP boundary error (`name` + string `code`): the owner
 * may be constructed from another module instance than this adapter's type import,
 * so `instanceof` is not a reliable discriminator here.
 */
function boundaryCode(error: unknown): string | null {
  if (!(error instanceof Error) || error.name !== 'McpBoundaryError') return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.length > 0 ? code : null;
}

/** Components of this package served for the sealed installation, keyed by tool name. */
function componentsFor(
  owner: InstalledMcpOwner,
  pluginKey: string,
  installationId?: string
): InstalledMcpReadyComponent[] {
  return owner
    .readyComponents()
    .filter(
      (component) =>
        component.packageKey === pluginKey &&
        (installationId === undefined || component.installationId === installationId)
    );
}

export function mapMcpOutcome(
  outcome: McpCallOutcome
): Record<string, unknown> | PluginExternalUnknownResult {
  const record = outcome.record;
  const evidence = {
    intentId: record.id,
    state: record.state,
    failure: record.failure,
    sendAttempts: record.sendAttempts,
    wireRequestIds: [...record.wireRequestIds],
    cancelRequested: record.cancelRequested,
    replay: outcome.replay
  };
  switch (record.state) {
    case 'succeeded':
      return { ...evidence, result: record.result };
    case 'tool-error':
      return { ...evidence, isError: true, result: record.result };
    case 'refused':
      return refuse(`mcp_refused:${record.failure ?? 'refused'}`);
    default:
      // unknown, or a crash-recovered sent/input-required/intended observation: the
      // external effect may have happened; the runtime settles the call UNKNOWN.
      return externalEffectUnknown(
        `MCP tools/call has no observable terminal state (${record.state}${record.failure ? `: ${record.failure}` : ''})`,
        evidence
      );
  }
}

async function runMcpOperation(
  options: McpExecutorOptions,
  toolName: string,
  context: PluginOperationContext
): Promise<Record<string, unknown> | PluginExternalUnknownResult> {
  const { invocation, installation, signal } = context;
  if (!installation) refuse('mcp_installation_pin_missing');
  if (installation.packageKey !== options.pluginKey) refuse('mcp_installation_pin_mismatch');
  // The model may send exactly `operation` (already dispatched by the target) and `arguments`.
  if (context.input['operation'] !== toolName) refuse('mcp_operation_mismatch');
  const keys = Object.keys(context.input);
  if (keys.some((key) => key !== 'arguments' && key !== 'operation'))
    refuse('mcp_reserved_argument');
  const args = context.input['arguments'];
  if (!isPlainObject(args)) refuse('mcp_arguments_invalid');
  const candidates = componentsFor(
    options.owner,
    options.pluginKey,
    installation.installationId
  ).filter(
    (component) =>
      component.controlVersion === installation.installationControlVersion &&
      component.packageDigest === installation.packageDigest &&
      component.tools.some((tool) => tool.name === toolName)
  );
  if (candidates.length === 0) refuse('mcp_tool_not_bound');
  if (candidates.length > 1) refuse('mcp_tool_ambiguous');
  const component = candidates[0]!;
  let outcome: McpCallOutcome;
  try {
    outcome = await options.owner.call(
      invocation,
      component.componentId,
      toolName,
      args,
      signal ?? undefined
    );
  } catch (error) {
    // Everything the owner throws is refused BEFORE any send (authorization, fence,
    // admission, conflict); the runtime persists post-send failures as records instead.
    const code = boundaryCode(error);
    if (code) refuse(`mcp_${code}`);
    const platformCode = (error as { code?: unknown } | null)?.code;
    if (error instanceof Error && typeof platformCode === 'string')
      refuse(`mcp_platform_${platformCode}`);
    throw error;
  }
  return mapMcpOutcome(outcome);
}

export function createMcpPluginExecutor(options: McpExecutorOptions): McpExecutorRuntime {
  if (!options.owner) throw new Error('mcp: executor requires the real InstalledMcpOwner');
  if (!options.pluginKey) throw new Error('mcp: executor requires the standard package key');
  const operationFor = (name: string): PluginOperation => ({
    name,
    // Every remote tools/call is an external effect whose completion this process cannot prove.
    sideEffect: 'external-unknown',
    handler: (context) => runMcpOperation(options, name, context)
  });
  const executor: PluginOperationExecutor = {
    pluginKey: options.pluginKey,
    version: options.version ?? '1.0.0',
    description:
      options.description ??
      `MCP tools of standard package ${options.pluginKey}: operations are the approved tool names currently served by this process.`,
    inputSchema: ARGUMENTS_SCHEMA,
    // Live projection: tools of ready components for this package; a tool name that
    // two ready components of one installation both expose is excluded (ambiguous).
    get operations(): readonly PluginOperation[] {
      const names = new Map<string, number>();
      for (const component of componentsFor(options.owner, options.pluginKey))
        for (const tool of component.tools) names.set(tool.name, (names.get(tool.name) ?? 0) + 1);
      const perInstallation = new Map<string, Set<string>>();
      const ambiguous = new Set<string>();
      for (const component of componentsFor(options.owner, options.pluginKey)) {
        const seen = perInstallation.get(component.installationId) ?? new Set<string>();
        for (const tool of component.tools) {
          if (seen.has(tool.name)) ambiguous.add(tool.name);
          seen.add(tool.name);
        }
        perInstallation.set(component.installationId, seen);
      }
      return [...names.keys()]
        .filter((name) => !ambiguous.has(name))
        .sort()
        .map(operationFor);
    }
  };
  return {
    executor,
    owner: options.owner,
    resume: () => options.owner.resumeSuspended(),
    close: () => options.owner.close()
  };
}
