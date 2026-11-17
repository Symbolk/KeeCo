import { createHash } from 'node:crypto';
import { memoryManagement } from '@keeco/plugins/builtin/memory/public';
import { z } from 'zod';
import { memoryScopeRefSchema, type MemoryScopeRef, type Principal } from '@keeco/contracts';
import type { RuntimePluginControls } from '@keeco/plugins/composition';
import type { SqliteDatabase } from '@keeco/storage';
import type { openLocalMemory } from './local-memory.js';
import type { SharedPluginTool } from './plugin-mcp-sharing.js';

export const memoryGrantScope = memoryScopeRefSchema
  .extend({ read: z.boolean(), write: z.boolean() })
  .strict()
  .refine((s) => s.read || s.write);
export type MemoryGrantScope = z.infer<typeof memoryGrantScope>;
const readInput = z.strictObject({ scope: memoryScopeRefSchema.strict() });
const writeInput = readInput.extend({
  text: z.string().max(1_000_000).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  commandId: z.string().min(1).max(128).optional()
});
type LocalOwner = Extract<Principal, { kind: 'local-owner' }>;
export type MemoryBinding = {
  packageKey: 'keeco.memory';
  installationId: 'keeco.memory';
  version: string;
  scopeKey: string;
  revision: number;
};
export function sharedMemoryMcp(
  db: SqliteDatabase,
  controls: RuntimePluginControls,
  current: () => Awaited<ReturnType<typeof openLocalMemory>>['core'] | undefined
) {
  const service = () => {
    const core = current();
    if (!core || core.closed) throw Error('memory_unavailable');
    return core;
  };
  const actor = (owner: LocalOwner) => ({
    user: { id: owner.scope.userId!, tenantId: owner.scope.tenantId! }
  });
  const document = async (owner: LocalOwner, scope: MemoryScopeRef) => {
    const result = await service().document(actor(owner), scope);
    if (result.private || !result.enabled) throw Error('memory_not_shareable');
    return result;
  };
  const tools: SharedPluginTool[] = [
    {
      name: 'memory.read',
      title: '读取记忆',
      description: 'Read the current Markdown document in an authorized scope.',
      readOnly: true,
      schema: readInput,
      call: async (owner, args) => document(owner, readInput.parse(args).scope)
    },
    {
      name: 'memory.write',
      title: '写入记忆',
      description:
        'Pass only scope to obtain the revision. To replace the Markdown document, include text, expectedRevision and a stable commandId.',
      readOnly: false,
      schema: writeInput,
      call: async (owner, args, grantId) => {
        const { scope, text, expectedRevision, commandId } = writeInput.parse(args);
        const current = await document(owner, scope);
        if (text === undefined && commandId === undefined && expectedRevision === undefined) {
          if (
            !(await service().scopes(actor(owner))).some(
              (s) => s.kind === scope.kind && s.id === scope.id && s.writable
            )
          )
            throw Error('memory_denied');
          return { revision: current.revision };
        }
        if (
          text === undefined ||
          commandId === undefined ||
          expectedRevision === undefined ||
          expectedRevision > current.revision
        )
          throw Error('memory_invalid_write');
        return service().saveDocument(actor(owner), {
          scope,
          memory: { text },
          enabled: true,
          expectedRevision,
          commandId: 'mcp:' + grantId + ':' + createHash('sha256').update(commandId).digest('hex')
        });
      }
    }
  ];
  return {
    key: 'keeco.memory' as const,
    tools,
    scopes: (owner: LocalOwner) => service().scopes(actor(owner)),
    async resolve(id: string): Promise<MemoryBinding | null> {
      if (id !== 'keeco.memory' || !current() || current()!.closed) return null;
      const state = await controls.authorizationSnapshot('keeco.memory');
      return state
        ? {
            packageKey: 'keeco.memory',
            installationId: 'keeco.memory',
            version: memoryManagement.version,
            scopeKey: state.scopeKey,
            revision: state.revision
          }
        : null;
    },
    async withCommit<T>(binding: MemoryBinding, task: () => Promise<T>): Promise<T> {
      return db.withCommitGuard(
        [
          {
            sql: "SELECT 1 FROM runtime_plugin_controls WHERE scope_key=? AND plugin_key=? AND revision=? AND enabled=1 AND phase='idle'",
            params: [binding.scopeKey, binding.packageKey, binding.revision],
            expectRows: 1,
            beforeCommit: true,
            repeatableRead: true
          }
        ],
        task
      );
    }
  };
}
