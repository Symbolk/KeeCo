import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { InMemoryInteractionStore } from '@keeco/interaction-runtime';
import { ProviderRegistry as BrowserRegistry } from '@keeco/browser-use';
import { ProviderRegistry as ComputerRegistry } from '@keeco/computer-use';
import { defineBrowserUsePlugin } from '@keeco/plugins/builtin/browser';
import { defineComputerUsePlugin } from '@keeco/plugins/builtin/computer';
import { HarnessBootstrap, defineNativeToolDefinitions } from '@keeco/execution-plane';
import { fixtureResolver } from './fixtures/dsh-run-path/helpers.js';

// These tests mount real plugin owners but never open a browser or computer.
// The only resources are in-memory stores and an isolated temporary directory.
describe.each(['browser', 'computer'] as const)(
  '%s plugin advertisement follows its owner',
  (kind) => {
    it('retracts tools before disposal, rejects stale callers and allows a fresh mount', async () => {
      const directory = await mkdtemp(join(tmpdir(), 'keeco-plugin-lifecycle-'));
      const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'device-lifecycle' });
      const dependencies = {
        store: new InMemoryInteractionStore(),
        authoritySource: {} as never,
        attachments: {} as never,
        node: { nodeId: 'node', authorityDomain: 'test' }
      };
      const registry = kind === 'browser' ? new BrowserRegistry() : new ComputerRegistry();
      const mount = () =>
        kind === 'browser'
          ? defineBrowserUsePlugin(
              { ...dependencies, launchRoot: directory },
              registry as BrowserRegistry
            )
          : defineComputerUsePlugin(
              { ...dependencies, driver: { binaryPath: '/unused-test-driver', version: 'test' } },
              registry as ComputerRegistry
            );
      let plugin: Awaited<ReturnType<typeof mount>> | undefined;
      try {
        const generation = await bootstrap.mount({
          role: 'api',
          ownerId: 'device-lifecycle',
          publicationId: 'device-lifecycle',
          entries: [],
          moduleResolver: fixtureResolver(new Map())
        });
        plugin = await mount();
        const stale = plugin;
        const dispose = plugin.registerTools((specs) =>
          bootstrap.registerCapabilityTools(
            defineNativeToolDefinitions({
              specs: specs.map((spec) => ({
                ...spec,
                sideEffect: spec.sideEffect as 'none' | 'idempotent' | 'external-unknown'
              })),
              runFor: async () => {
                throw new Error('no run');
              },
              invoke: async () => ({})
            })
          )
        );
        expect(bootstrap.capabilityCatalog.list().length).toBe(plugin.tools.length);
        expect(
          generation
            .internalContext()
            .tools.schemas()
            .some((t) => t.name.startsWith(kind + '.'))
        ).toBe(true);
        expect(await plugin.close()).toMatchObject({ leftovers: 0 });
        expect(bootstrap.capabilityCatalog.list()).toEqual([]);
        expect(registry.list()).toEqual([]);
        expect(() => stale.registerTools(() => () => {})).toThrow('closed');
        await expect(stale.invoke(kind + '.open', {}, {} as never)).rejects.toThrow('closed');
        dispose();
        plugin = await mount();
        expect(registry.list()).toHaveLength(1);
      } finally {
        await plugin?.close();
        await bootstrap.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
);
