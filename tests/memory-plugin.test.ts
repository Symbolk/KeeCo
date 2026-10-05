import { describe, expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import {
  InMemoryMemoryStoreRepository,
  KEECO_MEM_PLUGIN_NAME,
  MemoryError,
  createMemoryPlugin,
  loadBundledCoreMemoryGuide,
  memoryConfigSchema,
  type CoreMemoryAgentStore,
  type CoreMemoryCollaborationAccess,
  type CoreMemoryCollaborationMemoryStore,
  type CoreMemoryDocument,
  type CoreMemoryIdentityStore,
  type CoreMemoryUpdateRequest,
  type MemoryStoreRepository
} from '@keeco/memory';
import {
  InMemoryMemoryWorkbenchStore,
  KEECO_MEM_WORKBENCH_PLUGIN_NAME,
  MemoryWorkbenchError,
  createMemoryWorkbenchPlugin,
  memoryWorkbenchConfigSchema,
  type MemoryWorkbenchPlugin,
  type MemoryWorkbenchStore
} from '@keeco/memory-workbench';

function userDocument(userId: string, text: string): CoreMemoryDocument {
  return {
    entityType: 'user',
    entityId: userId,
    label: '自己',
    createdBy: userId,
    memory: { text, private: '', revision: 1 }
  };
}

function coreDeps(snapshot: CoreMemoryIdentityStore['snapshot']): {
  stores: MemoryStoreRepository;
  core: {
    collaborations: CoreMemoryCollaborationAccess;
    memory: CoreMemoryCollaborationMemoryStore;
    identities: CoreMemoryIdentityStore;
    agents: CoreMemoryAgentStore;
    guide: ReturnType<typeof loadBundledCoreMemoryGuide>;
  };
} {
  const unused = (): Promise<never> => Promise.reject(new Error('unused'));
  return {
    stores: new InMemoryMemoryStoreRepository(),
    core: {
      collaborations: {
        requireMembership: async () => undefined,
        listCollaborators: async () => []
      },
      memory: {
        getCollaborationMemory: unused,
        updateCollaborationMemory: unused
      },
      identities: {
        snapshot,
        update: async (request: CoreMemoryUpdateRequest) =>
          userDocument(request.entityId, request.text)
      },
      agents: {
        snapshot: async () => [],
        update: unused
      },
      guide: loadBundledCoreMemoryGuide()
    }
  };
}

describe('memory Cordis plugin', () => {
  it('exposes store and core-memory services on the context', async () => {
    const ctx = new Context();
    const fiber = ctx.plugin(
      createMemoryPlugin(
        coreDeps(async (_tenantId, _viewer, userIds) => ({
          tenant: {
            entityType: 'tenant',
            entityId: 't-1',
            label: 't-1',
            createdBy: 'u-1',
            memory: { text: '全局', private: '', revision: 1 }
          },
          teams: [],
          users: userIds.includes('u-1') ? [userDocument('u-1', '公开')] : []
        }))
      ),
      memoryConfigSchema.parse({})
    );
    await fiber;
    expect(fiber.name).toBe(KEECO_MEM_PLUGIN_NAME);
    const host = ctx.memory;
    try {
      const created = await host.stores.create('t-1', {
        name: 'notes',
        description: '',
        scope: 'tenant',
        config: {}
      });
      expect(created.name).toBe('notes');
      const self = await host.core.selfMemory({ tenantId: 't-1', userId: 'u-1' });
      expect(self.user.document.memory.text).toBe('公开');
      expect(host.closed).toBe(false);
    } finally {
      await fiber.dispose();
    }
    expect(host.closed).toBe(true);
  });

  it('dispose waits for an admitted store read, then rejects new calls', async () => {
    let release: (() => void) | undefined;
    const blocking: MemoryStoreRepository = {
      list: () =>
        new Promise((resolve) => {
          release = () => resolve([]);
        }),
      get: () => Promise.reject(new Error('unused')),
      create: () => Promise.reject(new Error('unused')),
      update: () => Promise.reject(new Error('unused')),
      delete: () => Promise.reject(new Error('unused'))
    };
    const deps = coreDeps(async () => {
      throw new Error('core snapshot unused');
    });
    const ctx = new Context();
    const fiber = ctx.plugin(
      createMemoryPlugin({ ...deps, stores: blocking }),
      memoryConfigSchema.parse({})
    );
    await fiber;
    const host = ctx.memory;
    const pending = host.stores.list('t-1', 10);
    await new Promise((resolve) => setImmediate(resolve));
    expect(release).toBeDefined();

    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const disposing = fiber.dispose();
    for (let turn = 0; turn < 20 && !host.stores.closed; turn += 1) await tick();
    expect(host.stores.closed).toBe(true);
    expect(host.core.closed).toBe(true);
    let settled = false;
    void disposing.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 5; turn += 1) await tick();
    expect(settled).toBe(false);

    release!();
    await disposing;
    await expect(pending).resolves.toEqual([]);
    await expect(host.stores.list('t-1', 10)).rejects.toMatchObject({
      code: 'memory_unavailable'
    });
    await expect(host.core.selfMemory({ tenantId: 't-1', userId: 'u-1' })).rejects.toBeInstanceOf(
      MemoryError
    );
    await expect(host.core.selfMemory({ tenantId: 't-1', userId: 'u-1' })).rejects.toMatchObject({
      code: 'core_memory_unavailable'
    });
  });
});

describe('memory workbench Cordis plugin', () => {
  it('serves an empty workbench and rejects calls after dispose', async () => {
    const ctx = new Context();
    const fiber = ctx.plugin(
      createMemoryWorkbenchPlugin({ store: new InMemoryMemoryWorkbenchStore() }),
      memoryWorkbenchConfigSchema.parse({})
    );
    await fiber;
    expect(fiber.name).toBe(KEECO_MEM_WORKBENCH_PLUGIN_NAME);
    const host = ctx.memoryWorkbench;
    try {
      const health = await host.workbench.health();
      expect(health.status).toBe('none');
      const items = await host.workbench.query('t-1', 'u-1', {
        source: '',
        kind: '',
        pluginStatus: '',
        keyword: '',
        from: null,
        to: null
      });
      expect(items).toEqual([]);
    } finally {
      await fiber.dispose();
    }
    await expect(host.workbench.health()).rejects.toBeInstanceOf(MemoryWorkbenchError);
    await expect(host.workbench.health()).rejects.toMatchObject({
      code: 'memory_workbench_unavailable'
    });
  });

  it('dispose waits for an admitted plugin probe', async () => {
    let release: (() => void) | undefined;
    const plugin: MemoryWorkbenchPlugin = {
      id: 'openviking',
      name: 'OpenViking',
      baseUrl: 'http://127.0.0.1:9',
      health: () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true });
        }),
      sessions: () => Promise.reject(new Error('unused')),
      listDirectory: () => Promise.reject(new Error('unused')),
      readFile: () => Promise.reject(new Error('unused')),
      search: () => Promise.reject(new Error('unused')),
      push: () => Promise.reject(new Error('unused'))
    };
    const store: MemoryWorkbenchStore = {
      put: () => Promise.reject(new Error('unused')),
      list: () => Promise.reject(new Error('unused')),
      get: () => Promise.reject(new Error('unused')),
      beginPush: () => Promise.reject(new Error('unused')),
      finishPush: () => Promise.reject(new Error('unused'))
    };
    const ctx = new Context();
    const fiber = ctx.plugin(
      createMemoryWorkbenchPlugin({ store, plugins: [plugin] }),
      memoryWorkbenchConfigSchema.parse({})
    );
    await fiber;
    const host = ctx.memoryWorkbench;
    const pending = host.workbench.health();
    await new Promise((resolve) => setImmediate(resolve));
    expect(release).toBeDefined();
    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const disposing = fiber.dispose();
    for (let turn = 0; turn < 20 && !host.closed; turn += 1) await tick();
    expect(host.closed).toBe(true);
    let settled = false;
    void disposing.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 5; turn += 1) await tick();
    expect(settled).toBe(false);
    release!();
    await disposing;
    await expect(pending).resolves.toMatchObject({ status: 'online', connected: true });
  });
});
