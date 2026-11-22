import { UISurfaceRegistry } from '@keeco/shared/pluginUI/index';
import { Context } from '@keeco/cordis';
import { expect, it, vi } from 'vitest';
import {
  createMeetingUIPlugin,
  MeetingUIRegistry,
  bundledMeetingUIPlugin
} from '@keeco/plugins/meeting/client';
import type { MeetingUIContribution } from '@keeco/plugins/meeting/client';

const definition = (version = '0.1.0'): MeetingUIContribution => ({
  pluginKey: 'keeco.meeting',
  version,
  contractVersion: 1,
  load: vi.fn(async () => {
    throw new Error('UI must remain lazy');
  })
});
it('owns recording cleanup, blocks new leases on unload and awaits capture draining', async () => {
  const root = new Context();
  const registry = new MeetingUIRegistry(root);
  const plugin = root.plugin(createMeetingUIPlugin(definition()));
  await plugin;
  const binding = registry.resolve();
  let finish!: () => void;
  const close = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  binding.acquire(close);
  let disposed = false;
  const stopping = plugin.dispose().then(() => {
    disposed = true;
  });
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(disposed).toBe(false);
  expect(() => binding.assertActive()).toThrow('不可用');
  expect(() => registry.resolve()).toThrow('不可用');
  finish();
  await stopping;
  expect(disposed).toBe(true);
});
it('retains bound versions and cannot remove a newer release during old cleanup', async () => {
  const root = new Context();
  const registry = new MeetingUIRegistry(root);
  const old = root.plugin(createMeetingUIPlugin(definition()));
  await old;
  const pinned = registry.resolve();
  const close = vi.fn(async () => {});
  const release = pinned.acquire(close);
  release();
  const next = root.plugin(createMeetingUIPlugin(definition('0.2.0')));
  await next;
  expect(pinned.version).toBe('0.1.0');
  await old.dispose();
  expect(close).not.toHaveBeenCalled();
  expect(registry.resolve().version).toBe('0.2.0');
  expect(() => pinned.assertActive()).toThrow();
  await next.dispose();
});
it('fences new captures while draining before deactivation and can restore after a rejected change', async () => {
  const root = new Context();
  const registry = new MeetingUIRegistry(root);
  const plugin = root.plugin(createMeetingUIPlugin(definition()));
  await plugin;
  const binding = registry.resolve();
  let finish!: () => void;
  const release = binding.acquire(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const stopping = binding.prepareDeactivation();
  expect(() => binding.assertActive()).toThrow('不可用');
  expect(registry.snapshot()).toBeUndefined();
  finish();
  const restore = await stopping;
  expect(registry.snapshot()).toBeUndefined();
  restore();
  expect(registry.resolve()).toBe(binding);
  release();
  await plugin.dispose();
});
it('rejects invalid contracts and competing owners and mounts the bundled release lazily', async () => {
  const root = new Context();
  const registry = new MeetingUIRegistry(root);
  expect(() => registry.register(root, { ...definition(), contractVersion: 2 } as never)).toThrow(
    'contract'
  );
  expect(() => registry.register(root, definition('latest'))).toThrow('version');
  const remove = registry.register(root, definition());
  expect(() => registry.register(root, definition())).toThrow('version');
  expect(() => registry.register(root, { ...definition('1.0.0'), pluginKey: 'other' })).toThrow(
    'owner'
  );
  await remove();
  const isolated = new Context();
  const slots = new UISurfaceRegistry(isolated);
  const registrations = vi.spyOn(MeetingUIRegistry.prototype, 'register');
  const bundled = slots
    .scope(isolated, {
      bundledPluginKey: 'keeco.meeting',
      moduleId: 'keeco.meeting',
      version: '0.1.0',
      generation: 'test'
    })
    .plugin(bundledMeetingUIPlugin());
  await bundled;
  const owned = registrations.mock.contexts.at(-1)! as MeetingUIRegistry;
  expect(owned.resolve().pluginKey).toBe('keeco.meeting');
  await bundled.dispose();
  expect(() => owned.resolve()).toThrow();
  registrations.mockRestore();
});
