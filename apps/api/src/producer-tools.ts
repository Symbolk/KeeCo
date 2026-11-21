import type { LocalActor } from './app-core.js';
import { join } from 'node:path';
import { currentModelInvocationOrigin } from '@keeco/agent-runtime';
import type { BuiltinToolContribution } from '@keeco/plugins/catalog';
import { applicationDomains, type SqliteApplicationInvocation } from '@keeco/execution-plane';
import type { HostBundle } from './builtin-bundles.js';
import type { PluginEngineHost } from './plugin-engine-host.js';

export interface ProducerToolOptions {
  bundle: HostBundle;
  host: {
    validateProgram(id: string): Promise<void>;
  };
  directory: string;
  configuration: Record<string, string>;
  bridge(): PluginEngineHost | undefined;
  authority(): SqliteApplicationInvocation | undefined;
  lifetime(): AbortSignal | undefined;
}

interface ProducerTool extends Pick<
  BuiltinToolContribution,
  'id' | 'description' | 'schema' | 'sideEffect' | 'display'
> {
  resources: 'browser' | 'host';
  readOnlyBrowser(args: Record<string, unknown>): boolean;
  capabilities: string[];
  useUniqueBrowser?: boolean;
  networkHosts?: string[];
  prepare?(
    args: Record<string, unknown>,
    run: Parameters<BuiltinToolContribution['run']>[1],
    actor: LocalActor
  ): Promise<{ arguments: Record<string, unknown>; networkHosts?: string[] }>;
}

/** The selected session operation, live installation and exact Bundle bytes authorize each call. */
export function producerTools(
  name: 'klein' | 'knowledge-subscription',
  options: ProducerToolOptions,
  adapterPath: string,
  tools: ProducerTool[]
): BuiltinToolContribution[] {
  const allowed = applicationDomains[name];
  if (
    allowed.length !== tools.length ||
    !allowed.every((id) => tools.some((tool) => tool.id === id))
  )
    throw Error(`${name}_permission_inventory_changed`);
  const adapter = options.bundle.supply.files.find((file) => file.path === adapterPath);
  if (!adapter) throw Error(`${name}_adapter_missing`);
  const executableId = 'bundle.' + name;
  return tools.map((tool) => {
    const { id, description, schema, sideEffect, display } = tool;
    return {
      id,
      description,
      schema,
      ...(sideEffect ? { sideEffect } : {}),
      ...(display ? { display } : {}),
      executionTimeoutMs: 600000,
      async run(input, run, signal, dispatch) {
        const lifetime = options.lifetime();
        const bridge = options.bridge();
        const invocation = currentModelInvocationOrigin();
        const pin = run.binding?.tools.find((tool) => tool.capability === id);
        const authority = options.authority();
        if (
          !lifetime ||
          !bridge ||
          !authority ||
          !invocation ||
          invocation.runId !== run.id ||
          !invocation.sessionId ||
          pin?.component?.packageDigest !== options.bundle.supply.digest ||
          !dispatch?.native ||
          !pin.sessionPlugin ||
          !('cordis' in pin.sessionPlugin) ||
          pin.sessionPlugin.cordis.sourceNamespace !== 'bundled' ||
          !pin.sessionPlugin.operations.includes(id) ||
          pin.sessionPlugin.cordis.packageKey !== name
        )
          throw Error(`${name}_plugin_dispatch_required`);
        const active = AbortSignal.any([
          lifetime,
          ...(signal ? [signal] : []),
          AbortSignal.timeout(600000)
        ]);
        const declared = dispatch.declaredArguments ?? input;
        const args = schema.parse(declared);
        const access = () => authority.invocation(run, id, declared, dispatch.native);
        const assertCurrent = async () => {
          active.throwIfAborted();
          await access();
          active.throwIfAborted();
        };
        active.throwIfAborted();
        const current = await access();
        active.throwIfAborted();
        await options.host.validateProgram(executableId);
        const prepared = tool.prepare
          ? await current.invocation.withCommitGuard(() =>
              tool.prepare!(args, run, {
                ownerId: current.ownerId,
                tenantId: invocation.principal.tenantId,
                userId: invocation.principal.subjectId
              })
            )
          : undefined;
        const hosts = prepared?.networkHosts ?? tool.networkHosts;
        const result = (await bridge.invokeBundle(
          {
            executableId,
            installationId: pin.component.installationId,
            invocation,
            toolName: id,
            arguments: prepared?.arguments ?? args,
            signal: active,
            assertCurrent,
            readOnlyBrowser: tool.readOnlyBrowser(args),
            useUniqueBrowser: tool.useUniqueBrowser === true,
            bundleGuard: async (task) => (await access()).invocation.withCommitGuard(task)
          },
          {
            entry: join(options.directory, adapter.path),
            sha256: adapter.digest.replace(/^sha256:/, ''),
            configuration: options.configuration,
            resources: tool.resources,
            displayName: typeof display?.provider === 'string' ? display.provider : name,
            ...(hosts ? { networkHosts: hosts } : {}),
            capabilities: tool.capabilities
          }
        )) as { structuredContent: Record<string, unknown> };
        return result.structuredContent;
      }
    };
  });
}
