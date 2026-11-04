import { executionValueDigest } from '@keeco/agent-runtime';
import { z } from 'zod';
import type { BuiltinToolContribution } from '../types.js';
import type { ApplicationInvocation } from '../application-invocation.js';
import { fileOperation } from './operations.js';
import type { PersonalFilesService } from './service.js';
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
  return [
    {
      id: 'files.list',
      title: '浏览个人文件',
      description:
        'Browse the personal file library, not project workspace files. Discover authoritative IDs; never invent IDs.',
      sideEffect: 'none' as const,
      schema: z.object({
        parentId: z.string().optional(),
        query: z.string().default(''),
        type: z.enum(['all', 'document', 'attachment']).default('all'),
        offset: z.number().int().min(0).default(0)
      })
    },
    {
      id: 'files.read',
      title: '读取个人文件',
      description:
        'Read personal file metadata and a small text preview. Structured Office contents use the document authority.',
      sideEffect: 'none' as const,
      schema: z.object({ kind: z.enum(['document', 'attachment']), id: z.string() })
    },
    {
      id: 'files.manage',
      title: '管理个人文件',
      description:
        'Create txt/md files or folders, rename, copy, move, or soft-delete personal library entries. Copy also requires file reading. Project files and Office content editing use their own authorities.',
      sideEffect: 'external-unknown' as const,
      schema: z.object({ operation: fileOperation })
    }
  ].map((definition) => ({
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
