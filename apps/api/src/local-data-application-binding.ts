import { z } from 'zod';
import type { BoundSessionPlugin, BoundTool } from '@keeco/agent-runtime';
import type { StandardActor } from '@keeco/plugin-platform';
import {
  DATA_SESSION_INSTRUCTIONS,
  isDataSelection,
  type DataChatTool,
  type DataSettings
} from '@keeco/plugins/builtin/data';

const bindingSchema = z.strictObject({
  installationId: z.uuidv7(),
  appId: z.uuidv7(),
  revisionId: z.uuidv7(),
  controlRevision: z.number().int().nonnegative(),
  versionId: z.uuidv7(),
  artifactDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/)
});
export type DataApplicationBinding = z.infer<typeof bindingSchema>;
/** The standard application service owns admission and the installation commit fence. */
export interface DataApplicationPort {
  resolve(actor: StandardActor, installationId?: string): Promise<DataApplicationBinding | null>;
  /** Verify an original receipt's immutable preparation, then return the current
   * admitted binding for reading it. This never makes an old binding executable. */
  resolveHistorical(
    actor: StandardActor,
    binding: DataApplicationBinding
  ): Promise<DataApplicationBinding>;
  /** Classify an original App tool through its owned package. Null proves a
   * different application; missing/stale Data references must throw. */
  resolveInvocation(
    actor: StandardActor,
    tool: BoundTool
  ): Promise<{ application: DataApplicationBinding; operation: DataChatTool } | null>;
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
      id: `data-application-${sealed.installationId}`,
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

/** A sealed binding must originate from the canonical application declaration. */
export async function validateDataApplicationBinding(
  port: Pick<DataApplicationPort, 'assert'>,
  actor: StandardActor,
  entry: BoundSessionPlugin
): Promise<DataApplicationBinding> {
  const binding = dataApplicationContextOf(entry);
  if (!binding) throw new Error('data_application_binding_required');
  await port.assert(actor, binding);
  return binding;
}

/** Reconstruct the same immutable module after host preparation changes.
 * This grants no tool execution: validateDataApplicationBinding and the
 * operation's permission/commit guards still gate every actual invocation. */
export async function validateDataApplicationModule(
  port: Pick<DataApplicationPort, 'resolveHistorical' | 'assert'>,
  actor: StandardActor,
  entry: BoundSessionPlugin
): Promise<void> {
  const original = dataApplicationContextOf(entry);
  if (!original) throw new Error('data_application_binding_required');
  const admitted = await port.resolveHistorical(actor, original);
  await port.assert(actor, admitted);
}
