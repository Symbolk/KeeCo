import type { Composition } from '@keeco/plugins/composition/portable';
import { CoreMemoryHost, memoryProjection } from '@keeco/plugins/builtin/memory/portable';
import { z } from 'zod';
import { sha256Hex } from '@keeco/contracts/sha256';
import type { ContextPolicyService } from '@keeco/harness';
import { previewMemoryRecall } from '@keeco/plugins/builtin/memory/portable';
import { mobileMemoryPayloads } from '@keeco/contracts/mobile-memory';
import {
  SqliteCoreMemory,
  PortableCallGate,
  CoreMemoryError,
  type ResourceMemoryProvider,
  type MemoryCommands,
  type MemoryWritePolicySource
} from '@keeco/memory/portable';
import { createPortableRuntimeAsyncContext } from '@keeco/harness/platform-portable';
import {
  openLocalMemoryOwner,
  MemoryCallError,
  type MemoryCallReader,
  type ScopedMemoryActor
} from '@keeco/execution-plane/memory-portable';
import type { CapabilityPermissions } from '@keeco/execution-plane/harness-portable';
import type { MobileSqliteDriver } from './sqlite-driver.js';
import type { TrustedSessionStores } from './trusted-session-entries.js';
import type { TrustedAccountView } from './trusted-entries.js';
import { TrustedEntryFailure, type TrustedEntryHandler } from './trusted-engine-core.js';

export interface TrustedMemoryServices {
  entries: Map<string, TrustedEntryHandler>;
  provider: ResourceMemoryProvider & MemoryCommands & MemoryWritePolicySource;
  readonly core: SqliteCoreMemory<ScopedMemoryActor>;
  authorizeResultTransfer(entry: string, payload: unknown): Promise<null | (() => Promise<void>)>;
  dispose(): Promise<void>;
}

/** Native host adapter over the same local resource authority, documents and trace reader. */
interface TrustedMemoryOptions {
  driver: MobileSqliteDriver;
  stores: TrustedSessionStores;
  resolveCurrent(): Promise<TrustedAccountView | null>;
  permissions(): Pick<CapabilityPermissions, 'identity'> | null;
  calls(): MemoryCallReader | undefined;
  selection?(): Pick<ContextPolicyService, 'select'> | undefined;
}

export async function openTrustedMemory(
  options: TrustedMemoryOptions & { composition: Pick<Composition, 'mount'> }
): Promise<TrustedMemoryServices> {
  let result!: TrustedMemoryServices;
  await options.composition.mount({
    name: '@keeco/plugins/builtin/memory',
    projection: memoryProjection,
    plugin: {
      name: 'keeco-mobile-memory',
      provide: ['memory'],
      async apply(ctx) {
        const owner = await openMemoryEntries(options);
        ctx.effect(() => () => owner.dispose());
        new CoreMemoryHost(ctx, { core: owner.core });
        result = owner;
      }
    }
  });
  return result;
}

async function openMemoryEntries(options: TrustedMemoryOptions): Promise<TrustedMemoryServices> {
  let disposed = false;
  const actor = async () => {
    if (disposed) throw new Error('core_memory_closed');
    const account = await options.resolveCurrent();
    if (!account?.ownerUser) throw new CoreMemoryError('memory_denied');
    return {
      accountId: account.accountId,
      tenantId: account.ownerUser.tenantId,
      userId: account.ownerUser.userId
    };
  };
  const owner = await openLocalMemoryOwner({
    openStore: (authority) =>
      SqliteCoreMemory.open(
        options.driver,
        authority,
        new PortableCallGate(createPortableRuntimeAsyncContext<PortableCallGate>())
      ),
    runs: options.stores.runs,
    sessions: options.stores.sessions,
    projects: options.stores.projects,
    actor,
    permissions: {
      identity: async (authentication) => {
        const permissions = options.permissions();
        if (!permissions) throw new CoreMemoryError('memory_denied');
        return permissions.identity(authentication);
      }
    }
  });
  const entries = new Map<string, TrustedEntryHandler>();
  function register<T>(
    operation: string,
    schema: z.ZodType<T>,
    work: (source: { user: { id: string; tenantId: string } }, input: T) => Promise<unknown>
  ) {
    entries.set(operation, async (raw) => {
      const parsed = schema.safeParse(raw ?? {});
      if (!parsed.success)
        throw new TrustedEntryFailure('trusted_payload_invalid', 'Invalid memory request');
      try {
        const current = await actor();
        return await work(
          { user: { id: current.userId, tenantId: current.tenantId } },
          parsed.data
        );
      } catch (error) {
        if (error instanceof CoreMemoryError)
          return {
            ok: false,
            status:
              error.code === 'memory_denied' ? 403 : error.code === 'memory_invalid' ? 400 : 409,
            code: error.code,
            message:
              error.code === 'memory_denied'
                ? '当前没有此范围的权限。'
                : '记忆已发生变化，请刷新后重试。'
          };
        if (error instanceof MemoryCallError)
          return {
            ok: false,
            status:
              error.code === 'memory_call_denied'
                ? 403
                : error.code === 'memory_call_changed'
                  ? 409
                  : 503,
            code: error.code,
            message: '此条记忆调用记录暂不可用。'
          };
        if (error instanceof Error && error.message === 'core_memory_closed')
          return {
            ok: false,
            status: 503,
            code: 'memory_unavailable',
            message: '记忆服务暂不可用。'
          };
        throw error;
      }
    });
  }
  register(
    'memory.recall.preview',
    mobileMemoryPayloads['memory.recall.preview'],
    async (source, input) => {
      const policy = options.selection?.();
      if (!policy)
        return {
          ok: false,
          status: 503,
          code: 'context_policy_unavailable',
          message: '记忆预览暂不可用。'
        };
      return previewMemoryRecall(owner.core, source, input, policy, AbortSignal.timeout(5000));
    }
  );
  register('memory.scopes', mobileMemoryPayloads['memory.scopes'], async (source) => ({
    scopes: await owner.core.scopes(source)
  }));
  register('memory.document.get', mobileMemoryPayloads['memory.document.get'], (source, input) =>
    owner.core.document(source, input)
  );
  register('memory.document.save', mobileMemoryPayloads['memory.document.save'], (source, input) =>
    owner.core.saveDocument(source, input)
  );
  register(
    'memory.document.history',
    mobileMemoryPayloads['memory.document.history'],
    async (source, input) => {
      const scope = { kind: input.kind, id: input.id };
      if (input.view === 'index')
        return owner.core.historyIndex(source, scope, {
          ...(input.beforeRevision === undefined ? {} : { beforeRevision: input.beforeRevision }),
          ...(input.limit === undefined ? {} : { limit: input.limit })
        });
      if (input.view === 'version') {
        const version = await owner.core.historyVersion(source, scope, input.revision);
        return version
          ? { version }
          : {
              ok: false,
              status: 404,
              code: 'memory_history_version_missing',
              message: '此记忆版本不存在。'
            };
      }
      return { history: await owner.core.history(source, scope) };
    }
  );
  register(
    'memory.document.forget',
    mobileMemoryPayloads['memory.document.forget'],
    (source, input) => owner.core.forget(source, input)
  );
  register('memory.call', mobileMemoryPayloads['memory.call'], async (_source, input) => {
    const current = await actor();
    const reader = options.calls();
    if (!reader) throw new MemoryCallError('memory_call_unavailable');
    return reader.read(current, input.sessionId, input.itemId);
  });
  return {
    entries,
    provider: owner.provider,
    get core() {
      return owner.core;
    },
    async authorizeResultTransfer(entry, payload) {
      if (
        entry !== 'memory.document.get' &&
        entry !== 'memory.document.history' &&
        entry !== 'memory.call'
      )
        return null;
      const initial = await actor();
      const sameActor = async () => {
        const current = await actor();
        if (
          current.accountId !== initial.accountId ||
          current.tenantId !== initial.tenantId ||
          current.userId !== initial.userId
        )
          throw new CoreMemoryError('memory_denied');
        return { user: { id: current.userId, tenantId: current.tenantId } };
      };
      if (entry === 'memory.call') {
        const input = mobileMemoryPayloads['memory.call'].parse(payload);
        const read = async () => {
          await sameActor();
          const reader = options.calls();
          if (!reader) throw new MemoryCallError('memory_call_unavailable');
          return sha256Hex(
            JSON.stringify(await reader.read(initial, input.sessionId, input.itemId))
          );
        };
        const fingerprint = await read();
        return async () => {
          if ((await read()) !== fingerprint) throw new MemoryCallError('memory_call_changed');
        };
      }
      const input = mobileMemoryPayloads[entry].parse(payload);
      const scope = { kind: input.kind, id: input.id };
      // Every owner write (including forget) atomically appends a version.
      // Revalidate through its bounded metadata read rather than loading the
      // current document's full body for every fragment or history page.
      const readRevision = async () =>
        (await owner.core.historyIndex(await sameActor(), scope, { limit: 1 })).items[0]
          ?.revision ?? 0;
      const revision = await readRevision();
      return async () => {
        if ((await readRevision()) !== revision) throw new CoreMemoryError('memory_conflict');
      };
    },
    async dispose() {
      disposed = true;
      await owner.dispose();
    }
  };
}
