import { expect, it, vi } from 'vitest';
import { ProviderRegistry } from '@keeco/computer-use';
import type { Provider, InteractionStore, AuthoritySource } from '@keeco/interaction-runtime';
import { newEntityId } from '@keeco/ids';
import { defineComputerProviderPlugin } from '../../packages/plugins/src/builtin/computer/provider-plugin.js';

it('owns an injected provider and retracts tools before one idempotent disposal', async () => {
  const order: string[] = [];
  const provider = {
    dispose: vi.fn(async () => {
      order.push('dispose');
      return { disposed: 1, leftovers: 0 };
    })
  } as unknown as Provider & { dispose: () => Promise<{ disposed: number; leftovers: number }> };
  const registry = new ProviderRegistry();
  const plugin = defineComputerProviderPlugin(
    {
      store: {} as InteractionStore,
      authoritySource: {} as AuthoritySource,
      node: { nodeId: newEntityId(), authorityDomain: 'test' },
      providerId: 'android-device',
      provider
    },
    registry
  );
  plugin.registerTools(() => () => {
    order.push('retract');
  });
  expect(registry.resolve('android-device')).toBe(provider);
  expect(plugin.providerId).toBe('android-device');
  await Promise.all([plugin.close(), plugin.close()]);
  expect(order).toEqual(['retract', 'dispose']);
  expect(registry.list()).toEqual([]);
  await expect(plugin.invoke('computer.open', {}, {} as never)).rejects.toThrow('plugin_closed');
});

it('retains a provider with leftovers for quarantine and cleanup', async () => {
  const registry = new ProviderRegistry();
  const provider = {
    dispose: async () => ({ disposed: 0, leftovers: 1 })
  } as unknown as Provider & { dispose: () => Promise<{ disposed: number; leftovers: number }> };
  const plugin = defineComputerProviderPlugin(
    {
      store: {} as InteractionStore,
      authoritySource: {} as AuthoritySource,
      node: { nodeId: newEntityId(), authorityDomain: 'test' },
      providerId: 'android-device',
      provider
    },
    registry
  );
  expect((await plugin.close()).leftovers).toBe(1);
  expect(registry.resolve('android-device')).toBe(provider);
});
