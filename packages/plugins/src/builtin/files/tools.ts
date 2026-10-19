import { z } from 'zod';
import type { BuiltinToolContribution } from '../types.js';
import { sessionToolContext } from '../tool-context.js';
import { fileOperation } from './operations.js';
import type { SqliteFileCatalog } from './sqlite.js';
/** Shared catalog port: HTTP and agent operations use the same owner and rules. */
export function fileBuiltinTools(
  catalog: Pick<SqliteFileCatalog, 'list' | 'get' | 'operate'>
): BuiltinToolContribution[] {
  const actor = (
    run: Parameters<BuiltinToolContribution['run']>[1],
    dispatch: Parameters<BuiltinToolContribution['run']>[3]
  ) => {
    const c = sessionToolContext(run, dispatch);
    return { tenantId: c.scope.tenantId, userId: c.actor.id };
  };
  return [
    {
      id: 'files.list',
      description:
        'Browse the user’s personal file library, not project workspace files. Start here to discover authoritative IDs; use parentId to enter a folder, query to filter names, offset to paginate. Never invent IDs.',
      schema: z.object({
        parentId: z.string().optional(),
        query: z.string().default(''),
        type: z.enum(['all', 'document', 'attachment']).default('all'),
        offset: z.number().int().min(0).default(0)
      }),
      sideEffect: 'none',
      run: async (args, run, _signal, dispatch) =>
        catalog.list(actor(run, dispatch), args as Parameters<SqliteFileCatalog['list']>[1])
    },
    {
      id: 'files.read',
      description:
        'Inspect a discovered personal document or attachment: metadata and small text preview. Use office.inspect/read with the document ID for structured Office content.',
      schema: z.object({ kind: z.enum(['document', 'attachment']), id: z.string() }),
      sideEffect: 'none',
      run: async (args, run, _signal, dispatch) =>
        catalog.get(actor(run, dispatch), args as Parameters<SqliteFileCatalog['get']>[1])
    },
    {
      id: 'files.manage',
      description:
        'Organize the personal file library: create-folder, create-file (.txt/.md), rename, copy, move, delete. parentId=null is root. Discover IDs with files.list. Use Office for document contents. Deleting a folder removes its descendants from the library; only do so when required by the user’s task. Do not retry a successful create/copy.',
      schema: z.object({ operation: fileOperation }),
      sideEffect: 'external-unknown',
      run: async (args, run, signal, dispatch) => {
        signal?.throwIfAborted();
        return catalog.operate(actor(run, dispatch), fileOperation.parse(args.operation));
      }
    }
  ];
}
