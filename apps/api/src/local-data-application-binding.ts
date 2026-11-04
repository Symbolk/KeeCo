import { z } from 'zod';
import type { BoundSessionPlugin } from '@keeco/agent-runtime';
import type { StandardActor } from '@keeco/plugin-platform';
import {
  DATA_SESSION_INSTRUCTIONS,
  isDataSelection,
  type DataSettings
} from '@keeco/plugins/builtin/data';

const bindingSchema = z.strictObject({
  applicationInstallationId: z.uuidv7(),
  itemId: z.uuidv7(),
  versionId: z.uuidv7(),
  artifactDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  dataScopeInstallationId: z.uuidv7()
});
export type DataApplicationBinding = z.infer<typeof bindingSchema>;
/** AppStore supplies admission and its existing commit fence; this is not another authority. */
export interface DataApplicationPort {
  resolve(actor: StandardActor): Promise<DataApplicationBinding | null>;
  assert(actor: StandardActor, binding: DataApplicationBinding): Promise<void>;
  withCommit<T>(
    actor: StandardActor,
    binding: DataApplicationBinding,
    task: () => Promise<T>
  ): Promise<T>;
}
export function dataApplicationEntry(
  binding: DataApplicationBinding,
  operations: string[],
  settings?: DataSettings
): BoundSessionPlugin {
  const sealed = bindingSchema.parse(binding);
  return {
    selection: {
      cordis: { sourceNamespace: 'keeco-data', packageKey: 'keeco-data' },
      operations: [...operations]
    },
    version: sealed.artifactDigest,
    entry: {
      id: `data-application-${sealed.applicationInstallationId}`,
      name: `keeco-data.${sealed.artifactDigest.slice(7)}`,
      config: {
        dataApplication: sealed,
        dataInstructions: DATA_SESSION_INSTRUCTIONS,
        ...(settings ? { dataSettings: structuredClone(settings) } : {})
      }
    },
    inject: ['sessionCapabilities', 'systemPrompt', 'tools'],
    provide: []
  };
}
export function dataApplicationContextOf(entry: BoundSessionPlugin): DataApplicationBinding | null {
  const config = entry.entry.config as Record<string, unknown> | undefined;
  if (!config || !Object.hasOwn(config, 'dataApplication')) return null;
  const parsed = bindingSchema.safeParse(config['dataApplication']);
  if (!parsed.success || !isDataSelection(entry.selection))
    throw new Error('data_application_binding_invalid');
  const expected = dataApplicationEntry(parsed.data, []);
  if (
    entry.version !== expected.version ||
    entry.entry.id !== expected.entry.id ||
    entry.entry.name !== expected.entry.name ||
    Object.hasOwn(config, 'context')
  )
    throw new Error('data_application_binding_invalid');
  return parsed.data;
}

/** Revalidate the sealed run version. Resolving the current version is only needed
 * for historical Standard bindings, whose data namespace must retain its mapping. */
export async function validateDataApplicationBinding(
  port: DataApplicationPort,
  actor: StandardActor,
  entry: BoundSessionPlugin,
  legacyScope?: () => string
): Promise<DataApplicationBinding> {
  const native = dataApplicationContextOf(entry);
  const binding = native ?? (await port.resolve(actor));
  if (!binding) throw new Error('data_application_unavailable');
  if (!native && (!legacyScope || legacyScope() !== binding.dataScopeInstallationId))
    throw new Error('data_application_scope_mismatch');
  await port.assert(actor, binding);
  return binding;
}
