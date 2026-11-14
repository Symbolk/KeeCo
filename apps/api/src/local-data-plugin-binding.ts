import { z } from 'zod';
import { pluginComponentBindingSchema } from '@keeco/contracts';
import type { BoundSessionPlugin, BoundTool } from '@keeco/agent-runtime';
import type { StandardActor } from '@keeco/plugin-platform';
import {
  DATA_SESSION_INSTRUCTIONS,
  isDataSelection,
  type DataChatTool,
  type DataSettings
} from '@keeco/plugins/builtin/data';

export const dataPluginBindingSchema = pluginComponentBindingSchema.extend({
  packageKey: z.literal('@keeco/bundle-data'),
  componentId: z.literal('host')
});
export type DataPluginBinding = z.infer<typeof dataPluginBindingSchema>;
export interface DataPluginPort {
  resolve(actor: StandardActor, installationId?: string): Promise<DataPluginBinding | null>;
  /** Recover a retained new-system receipt of the same release; never authorizes execution of an old generation. */
  resolveHistorical(actor: StandardActor, binding: DataPluginBinding): Promise<DataPluginBinding>;
  resolveInvocation(
    actor: StandardActor,
    tool: BoundTool
  ): Promise<{ plugin: DataPluginBinding; operation: DataChatTool } | null>;
  assert(actor: StandardActor, binding: DataPluginBinding): Promise<void>;
  withCommit<T>(
    actor: StandardActor,
    binding: DataPluginBinding,
    task: () => Promise<T>
  ): Promise<T>;
}
export function dataPluginEntry(
  binding: DataPluginBinding,
  operations: string[],
  settings?: DataSettings
): BoundSessionPlugin {
  const sealed = dataPluginBindingSchema.parse(binding);
  return {
    selection: {
      cordis: { sourceNamespace: 'keeco-data', packageKey: 'keeco-data' },
      operations: [...operations]
    },
    version: sealed.packageDigest,
    entry: {
      id: `data-plugin-${sealed.installationId}`,
      name: `keeco-data.${sealed.packageDigest.slice(7)}`,
      config: {
        dataPlugin: sealed,
        dataInstructions: DATA_SESSION_INSTRUCTIONS,
        ...(settings ? { dataSettings: structuredClone(settings) } : {})
      }
    },
    inject: ['sessionCapabilities', 'systemPrompt', 'tools'],
    provide: []
  };
}
export function dataPluginContextOf(entry: BoundSessionPlugin): DataPluginBinding | null {
  const config = entry.entry.config as Record<string, unknown> | undefined;
  if (!config || !Object.hasOwn(config, 'dataPlugin')) return null;
  const parsed = dataPluginBindingSchema.safeParse(config['dataPlugin']);
  if (!parsed.success || !isDataSelection(entry.selection))
    throw new Error('data_plugin_binding_invalid');
  const expected = dataPluginEntry(parsed.data, []);
  if (
    entry.version !== expected.version ||
    entry.entry.id !== expected.entry.id ||
    entry.entry.name !== expected.entry.name ||
    Object.hasOwn(config, 'context')
  )
    throw new Error('data_plugin_binding_invalid');
  return parsed.data;
}
export async function validateDataPluginBinding(
  port: Pick<DataPluginPort, 'assert'>,
  actor: StandardActor,
  entry: BoundSessionPlugin
) {
  const binding = dataPluginContextOf(entry);
  if (!binding) throw new Error('data_plugin_binding_required');
  await port.assert(actor, binding);
  return binding;
}
export async function validateDataPluginModule(
  port: Pick<DataPluginPort, 'resolveHistorical' | 'assert'>,
  actor: StandardActor,
  entry: BoundSessionPlugin
) {
  const binding = dataPluginContextOf(entry);
  if (!binding) throw new Error('data_plugin_binding_required');
  await port.assert(actor, await port.resolveHistorical(actor, binding));
}
