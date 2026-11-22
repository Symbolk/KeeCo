import { executionValueDigest } from '@keeco/agent-runtime';
import type { BuiltinToolContribution } from '@keeco/plugins/catalog';
import {
  fileOperation,
  fileToolDefinitions,
  type PersonalFilesService,
  type ApplicationInvocation
} from '@keeco/files';
/** Native calls retain real Run dispatch and application declarations. */
export function fileBuiltinTools(
  resolve: () => PersonalFilesService | undefined,
  authorize: (
    run: Parameters<BuiltinToolContribution['run']>[1],
    capability: string,
    args: Record<string, unknown>,
    native: import('@keeco/contracts').NativeToolDispatchReference
  ) => Promise<{
    tenantId: string;
    userId: string;
    invocation: Extract<ApplicationInvocation, { kind: 'agent' }>;
  }>
): BuiltinToolContribution[] {
  return fileToolDefinitions.map((definition) => ({
    ...definition,
    display: { provider: '文件', operation: definition.title, summary: definition.title },
    async run(raw, run, signal, dispatch) {
      const input = definition.schema.parse(raw) as Record<string, unknown>,
        native = dispatch?.native;
      if (!native || native.runId !== run.id || native.callId !== `tool:${dispatch?.callId}`)
        throw new Error('application_native_dispatch_required');
      signal?.throwIfAborted();
      const access = await authorize(run, definition.id, input, native),
        service = resolve()?.forInvocation(access.invocation);
      if (!service) throw new Error('files_unavailable');
      const actor = { tenantId: access.tenantId, userId: access.userId };
      if (definition.id === 'files.manage') {
        const originalKey = `native:${run.id}:${native.callId}`;
        // Request idempotency only: preserve existing receipts and the catalog's 200-character ABI.
        const commandId =
          originalKey.length <= 200 ? originalKey : `native:${executionValueDigest(originalKey)}`;
        return service.nativeOperate(actor, fileOperation.parse(input.operation), commandId);
      }
      const result =
        definition.id === 'files.list'
          ? await service.list(actor, input as Parameters<typeof service.list>[1])
          : await service.get(actor, input as Parameters<typeof service.get>[1]);
      signal?.throwIfAborted();
      await authorize(run, definition.id, input, native);
      return result;
    }
  }));
}
