import { describe, it, expect } from 'vitest';
import { HarnessBootstrap } from '@keeco/execution-plane';
import { fixtureResolver } from './fixtures/dsh-run-path/helpers.js';
import type { Plugin, Context } from '@keeco/cordis';

describe('CR03 immutable publication/config behavior under real Host leases', () => {
  it('new publication acquires its own config while an accepted old lease retains its snapshot', async () => {
    const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'config-owner' });
    const plugin: Plugin<{ greeting: string }> = {
      name: 'widget',
      apply(ctx: Context, config: { greeting: string }) {
        ctx.provide('widgetGreeting', config.greeting);
      }
    };
    const resolver = fixtureResolver(new Map([['widget', plugin as Plugin]]));
    try {
      const old = await bootstrap.mountCandidate({
        role: 'api',
        ownerId: 'config-owner',
        installationId: 'installation',
        candidateId: 'a',
        publicationId: 'pub-a',
        entries: [{ id: 'widget', name: 'widget', config: { greeting: 'old' } }],
        moduleResolver: resolver
      });
      bootstrap.switchInstallation('installation', 'a', { publicationId: 'pub-a' });
      const oldLease = await bootstrap.acquire({
        generationId: old.id,
        publicationId: 'pub-a',
        bindingId: 'old-binding',
        kind: 'tool'
      });
      const next = await bootstrap.mountCandidate({
        role: 'api',
        ownerId: 'config-owner',
        installationId: 'installation',
        candidateId: 'b',
        publicationId: 'pub-b',
        entries: [{ id: 'widget', name: 'widget', config: { greeting: 'new' } }],
        moduleResolver: resolver
      });
      bootstrap.switchInstallation('installation', 'b', { publicationId: 'pub-b' });
      const newLease = await bootstrap.acquire({
        generationId: next.id,
        publicationId: 'pub-b',
        bindingId: 'new-binding',
        kind: 'tool'
      });
      expect(old.publicationId).toBe('pub-a');
      expect(next.publicationId).toBe('pub-b');
      expect(old.mountedEntries()[0]?.config).toEqual({ greeting: 'old' });
      expect(next.mountedEntries()[0]?.config).toEqual({ greeting: 'new' });
      expect(old.internalContext().get('widgetGreeting')).toBe('old');
      expect(next.internalContext().get('widgetGreeting')).toBe('new');
      await oldLease.release();
      await newLease.release();
    } finally {
      await bootstrap.close();
    }
  });
});
