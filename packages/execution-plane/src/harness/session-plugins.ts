import { Service, Context, type Plugin } from '@keeco/cordis';
import type { BoundSessionPlugin, ExecutionBinding, ExecutionTarget } from '@keeco/agent-runtime';
import {
  createCompositionPlugin,
  createCompositionRevision,
  type PluginRegistration
} from '@keeco/plugins';
import { ToolRuntime } from '@keeco/harness/runtime/tools';
import { SystemPrompt, renderPrompt, renderContextSections } from '@keeco/harness/runtime/context';
import { nativeToolParameters } from './tool-parameters.js';
import { defineNativeTargetToolDefinitions, type NativeRunResolver } from './native-tool-bridge.js';
import { SessionPluginBindingError } from './session-plugin-error.js';
import type { AgentBindingUseGuard } from '../agent-binding-use.js';

/** The scoped host port used by plugins that choose to expose governed tools.
 * A plugin that only provides services/hooks has no dependency on this port. */
class SessionCapabilities extends Service {
  constructor(
    ctx: Context,
    private readonly binding: ExecutionBinding,
    private readonly targets: readonly ExecutionTarget[],
    private readonly runFor: NativeRunResolver,
    private readonly modelTools: ToolRuntime | undefined,
    private readonly withBindingCommitGuard?: AgentBindingUseGuard
  ) {
    super(ctx, 'sessionCapabilities');
  }
  register(
    ctx: Context,
    capabilities: readonly string[],
    options: { initiallyVisible?: readonly string[] } = {}
  ) {
    const runtime = this.modelTools;
    if (!runtime && capabilities.length) throw new Error('session_tools_unavailable');
    for (const id of capabilities) {
      const tool = this.binding.tools.find((row) => row.capability === id);
      // The plugin can be composed with a narrower/empty tool grant.
      if (!tool) continue;
      const target = this.targets.find((value) => value.describeCapability?.(id));
      if (!target || target.describeCapability?.(id)?.version !== tool.capabilityVersion)
        throw new SessionPluginBindingError('session_plugin_capability_changed');
      for (const definition of defineNativeTargetToolDefinitions({
        target,
        capabilityId: id,
        runFor: this.runFor,
        ...(this.withBindingCommitGuard
          ? { withBindingCommitGuard: this.withBindingCommitGuard }
          : {})
      }))
        runtime!.register({
          ...definition,
          ...(options.initiallyVisible?.includes(id) ? { initiallyVisible: true as const } : {}),
          parameters: nativeToolParameters(definition.parameters, tool)
        });
    }
  }
}

/** Load the exact registered Cordis modules using a single Loader batch. */
export async function sessionPluginComposition(
  binding: ExecutionBinding,
  targets: readonly ExecutionTarget[],
  runFor: NativeRunResolver,
  resolve: (entry: BoundSessionPlugin) => Promise<PluginRegistration>,
  withBindingCommitGuard?: AgentBindingUseGuard
): Promise<readonly Plugin[]> {
  if (!binding.pluginComposition)
    return sessionPluginAdapters(binding, targets, runFor, withBindingCommitGuard);
  const installed = sessionPluginAdapters(
    { ...binding, tools: binding.tools.filter((tool) => !tool.cordis) },
    targets,
    runFor,
    withBindingCommitGuard
  );
  if (!binding.pluginComposition.length) return installed;
  const registrations = await Promise.all(binding.pluginComposition.map(resolve));
  const entries = binding.pluginComposition.map((row, index) => ({
    ...row.entry,
    ...(!('config' in row.entry) && registrations[index]?.config !== undefined
      ? { config: registrations[index]!.config }
      : {})
  }));
  for (const [index, registration] of registrations.entries()) {
    if (registration.name !== entries[index]!.name || registration.id !== entries[index]!.id)
      throw new SessionPluginBindingError('session_plugin_module_changed');
  }
  const modules = new Map<string, PluginRegistration>();
  for (const registration of registrations) {
    const previous = modules.get(registration.name);
    if (previous && previous.plugin !== registration.plugin)
      throw new Error('Conflicting Cordis module versions in one session');
    modules.set(registration.name, registration);
  }
  const preset = createCompositionPlugin(
    createCompositionRevision(binding.bindingId, entries),
    [...modules.values()].map(({ name, plugin }) => ({ name, plugin }))
  );
  return [
    ...installed,
    {
      name: 'session-plugin-composition',
      async apply(ctx) {
        // One shared private service realm for this composition: dependencies
        // see each other, sibling sessions and the application do not.
        const modelTools = ctx.get('tools') as ToolRuntime | undefined;
        let scope = ctx.isolate('sessionCapabilities');
        if (modelTools) {
          // Original modules keep a real private tool registry. Only governed
          // capability projections enter the Agent's model-facing registry.
          // The private registry must not contribute schemas to the Agent prompt.
          const toolRealm = Symbol('session-plugin-tools');
          const runtimeScope = scope.isolate('tools', toolRealm).isolate('systemPrompt');
          await runtimeScope.plugin(SystemPrompt, { includeHarnessIdentity: false });
          await runtimeScope.plugin(ToolRuntime);
          scope = scope.isolate('tools', toolRealm);
        }
        for (const service of new Set(binding.pluginComposition!.flatMap((row) => row.provide)))
          scope = scope.isolate(service);
        const host: Plugin.Object = {
          name: 'session-capabilities',
          apply(hostCtx) {
            new SessionCapabilities(
              hostCtx,
              binding,
              targets,
              runFor,
              modelTools,
              withBindingCommitGuard
            );
          }
        };
        await scope.plugin(host);
        await scope.plugin(preset);
      }
    }
  ];
}

export interface GraphSessionCompositionPort {
  project(
    runId: string,
    nodeKey: string,
    binding: ExecutionBinding,
    signal?: AbortSignal
  ): Promise<{
    instructions: string;
    contexts: string[];
  }>;
  release(runId: string, nodeKey?: string): Promise<void>;
}

/** Graph Agents own the same plugin preset for their lifetime. Each node gets
 * a private Cordis world; recovery reconstructs it from the sealed binding. */
export class GraphSessionCompositions implements GraphSessionCompositionPort {
  private readonly scopes = new Map<
    string,
    { runId: string; bindingId: string; root: Promise<Context> }
  >();
  private readonly timer: ReturnType<typeof setInterval>;
  private sweeping: Promise<void> | undefined;
  private closed = false;
  constructor(
    private readonly options: {
      plugins: (binding: ExecutionBinding) => Promise<readonly Plugin[]>;
      active: (runId: string) => Promise<boolean>;
    }
  ) {
    this.timer = setInterval(() => {
      this.sweeping ??= this.sweep().finally(() => {
        this.sweeping = undefined;
      });
      void this.sweeping.catch(() => {}); // Retain failed scopes for the next cleanup attempt.
    }, 3000);
    this.timer.unref();
  }
  private async sweep() {
    for (const runId of new Set([...this.scopes.values()].map((scope) => scope.runId)))
      if (!(await this.options.active(runId))) await this.release(runId);
  }
  async project(runId: string, nodeKey: string, binding: ExecutionBinding, signal?: AbortSignal) {
    if (this.closed) throw new Error('session_composition_closed');
    const key = JSON.stringify([runId, nodeKey]);
    let state = this.scopes.get(key);
    if (state && state.bindingId !== binding.bindingId)
      throw new Error('session_composition_binding_changed');
    if (!state) {
      const root = (async () => {
        const ctx = new Context();
        try {
          await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false });
          await ctx.plugin(ToolRuntime);
          for (const plugin of await this.options.plugins(binding)) await ctx.plugin(plugin);
          return ctx;
        } catch (error) {
          await ctx.fiber.dispose();
          throw error;
        }
      })();
      state = { runId, bindingId: binding.bindingId, root };
      this.scopes.set(key, state);
      void root.catch(() => {
        if (this.scopes.get(key) === state) this.scopes.delete(key);
      });
    }
    const root = await state.root;
    signal?.throwIfAborted();
    const assembly = await (root.get('systemPrompt') as SystemPrompt).assemble({
      ...(signal ? { signal } : {})
    });
    await assembly.validate?.(signal);
    return {
      instructions: renderPrompt(assembly),
      contexts: renderContextSections(assembly).map((row) => row.text)
    };
  }
  async release(runId: string, nodeKey?: string) {
    for (const [key, scope] of this.scopes) {
      if (
        scope.runId !== runId ||
        (nodeKey !== undefined && key !== JSON.stringify([runId, nodeKey]))
      )
        continue;
      const root = await scope.root;
      await root.fiber.dispose();
      this.scopes.delete(key);
    }
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    const results = await Promise.allSettled([
      this.sweeping,
      ...[...new Set([...this.scopes.values()].map((scope) => scope.runId))].map((runId) =>
        this.release(runId)
      )
    ]);
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failures.length)
      throw new AggregateError(
        failures.map((result) => result.reason),
        'Session composition cleanup failed'
      );
  }
}

/** Session adapters borrow the application plugin's governed capability.
 * Cordis owns every scoped registration and retracts it with the Agent scope.
 * No product names, HTTP bridges or persistent installation writes here. */
export function sessionPluginAdapters(
  binding: ExecutionBinding,
  targets: readonly ExecutionTarget[],
  runFor: NativeRunResolver,
  withBindingCommitGuard?: AgentBindingUseGuard
): readonly Plugin[] {
  const groups = new Map<string, (typeof binding.tools)[number][]>();
  for (const tool of binding.tools) {
    if (!tool.cordis && !tool.plugin && !tool.connector) continue;
    const id = tool.cordis
      ? `${tool.cordis.sourceNamespace}:${tool.cordis.packageKey}`
      : tool.plugin
        ? tool.plugin.installationId
        : `connector:${tool.connector!.connectorId}`;
    const group = groups.get(id) ?? [];
    group.push(tool);
    groups.set(id, group);
  }
  return [...groups].map(([id, tools]) => ({
    name: `session-adapter:${id}`,
    inject: ['tools', 'systemPrompt'],
    apply(ctx) {
      const runtime = ctx.tools;
      const unavailable: string[] = [];
      for (const tool of tools) {
        // Free conversations discover these tools without selecting a connection
        // or declaring them as task dependencies. Availability is not authority:
        // an unavailable optional tool is removed, never rebound or executed.
        const optional =
          !binding.agent &&
          !binding.agentDebug &&
          !binding.graph &&
          tool.connector?.unbound === true &&
          !tool.plugin &&
          !tool.cordis &&
          !tool.sessionPlugin &&
          !tool.workflow;
        const registrations: (() => void)[] = [];
        try {
          const target = targets.find((value) => value.describeCapability?.(tool.capability));
          const capability = target?.describeCapability?.(tool.capability);
          if (!target || !capability || capability.version !== tool.capabilityVersion)
            throw new SessionPluginBindingError('session_plugin_adapter_changed');
          const definitions = defineNativeTargetToolDefinitions({
            target,
            capabilityId: tool.capability,
            runFor,
            ...(withBindingCommitGuard ? { withBindingCommitGuard } : {})
          });
          for (const definition of definitions)
            registrations.push(
              runtime.register({
                ...definition,
                parameters: nativeToolParameters(definition.parameters, tool)
              })
            );
        } catch (error) {
          for (const dispose of registrations.reverse()) dispose();
          if (!optional) throw error;
          unavailable.push(tool.capability);
          ctx.logger('session-tools').warn('optional_tool_unavailable: %s', tool.capability);
        }
      }
      if (unavailable.length) {
        ctx.systemPrompt.context({
          name: `optional-tools:${id}`,
          order: ctx.systemPrompt.getContextOrder('OPTIONAL_TOOL_AVAILABILITY'),
          interpolate: false,
          text: `These optional tools are unavailable for this run: ${unavailable.join(', ')}. Do not call them or claim to have used them. Continue work that does not require them. If the user's task needs one, explain that the required tool is currently unavailable.`
        });
      }
    }
  }));
}
