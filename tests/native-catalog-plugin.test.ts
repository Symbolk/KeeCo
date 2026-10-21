import { expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { createNativeAgentCatalogPlugin } from '../packages/plugins/src/builtin/external-agents/catalog-plugin.js';
import { DesktopExternalAgentLibrary } from '../packages/plugins/src/builtin/external-agents/library.js';
import { CodexNativeLibrary } from '../packages/plugins/src/builtin/external-agents/codex-library.js';

it('Cordis disposal closes protocol clients, drains pending reads and rejects retained ports', async () => {
  const root = new Context();
  let rejectRead!: (error: Error) => void;
  const rpc = {
    request: vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectRead = reject;
        })
    ),
    notify: vi.fn(),
    close: vi.fn(async () => rejectRead?.(new Error('closed')))
  };
  const library = new DesktopExternalAgentLibrary(
    '/unused',
    { codex: new CodexNativeLibrary(async () => rpc) },
    []
  );
  const fiber = root.plugin(
    createNativeAgentCatalogPlugin({
      db: { migrate: async () => {} } as unknown as Parameters<
        typeof createNativeAgentCatalogPlugin
      >[0]['db'],
      projects: {} as Parameters<typeof createNativeAgentCatalogPlugin>[0]['projects'],
      sessions: {} as Parameters<typeof createNativeAgentCatalogPlugin>[0]['sessions'],
      workspaceId: 'test',
      library
    })
  );
  await fiber;
  const retained = root.nativeAgentCatalog;
  const read = retained.library.read('codex');
  const rejected = expect(read).rejects.toThrow('closed');
  await vi.waitFor(() => expect(rpc.request).toHaveBeenCalled());
  await fiber.dispose();
  await rejected;
  expect(rpc.close).toHaveBeenCalled();
  await expect(retained.library.read('codex')).rejects.toThrow('plugin_closed');
  await expect(
    retained.links.sources({ tenantId: 't', userId: 'u' }, 'session', [])
  ).rejects.toThrow('plugin_closed');
  await root.fiber.dispose();
});

it('only explicitly enabled metadata compatibility readers are available', async () => {
  const library = new DesktopExternalAgentLibrary('/unused', {}, ['workbuddy']);
  expect((await library.read('codex')).state).toBe('unsupported');
  expect((await library.read('workbuddy')).source).toBe('local-metadata');
  await library.close();
});
