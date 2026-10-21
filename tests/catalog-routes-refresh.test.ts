import { expect, it } from 'vitest';
import { HarnessBootstrap } from '@keeco/execution-plane';
import type { ModelClient } from '@keeco/agent-runtime';
import type { LlmRuntime } from '@keeco/harness/runtime/models';
import { createUserMessage } from '@keeco/harness/runtime/types';
import { fixtureResolver } from './fixtures/dsh-run-path/helpers.js';

it('atomically refreshes overlapping catalog providers, preserves in-flight calls, and rolls back an invalid update', async () => {
  const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'catalog-test' });
  const generation = await bootstrap.mount({
    role: 'api',
    ownerId: 'catalog-test',
    publicationId: 'catalog-test',
    entries: [],
    moduleResolver: fixtureResolver(new Map())
  });
  const llm = generation.internalContext().get('llm') as LlmRuntime;
  let release!: () => void;
  let admitted!: () => void;
  const entered = new Promise<void>((resolve) => {
    admitted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const client = (text: string, wait = false): ModelClient => ({
    id: text,
    async generate() {
      if (wait) {
        admitted();
        await gate;
      }
      return { content: text, toolCalls: [] };
    }
  });
  const read = async (provider: string) => {
    const chunks = [];
    for await (const chunk of llm.stream({
      provider,
      model: 'test',
      messages: [
        createUserMessage({ content: [{ type: 'text', text: 'test' }], source: { kind: 'user' } })
      ]
    }))
      chunks.push(chunk);
    return JSON.stringify(chunks);
  };
  try {
    bootstrap.updateCatalogRoutes({
      routes: { 'catalog:chat': { name: 'Chat' } },
      clientFor: () => client('old-stream', true)
    });
    const pending = read('catalog:chat');
    await entered;
    bootstrap.updateCatalogRoutes({
      routes: { 'catalog:chat': { name: 'Chat updated' }, 'catalog:speech': { name: 'Speech' } },
      clientFor: () => client('new-stream')
    });
    expect(await read('catalog:chat')).toContain('new-stream');
    release();
    expect(await pending).toContain('old-stream');
    expect(() =>
      bootstrap.updateCatalogRoutes({
        routes: { 'catalog:chat': { name: '' } },
        clientFor: () => client('invalid')
      })
    ).toThrow();
    expect(await read('catalog:chat')).toContain('new-stream');
    bootstrap.updateCatalogRoutes({ routes: {}, clientFor: () => client('empty') });
    expect(llm.listProviders().filter((provider) => provider.id.startsWith('catalog:'))).toEqual(
      []
    );
    bootstrap.updateCatalogRoutes({
      routes: { 'catalog:chat': { name: 'Restored' } },
      clientFor: () => client('restored')
    });
    expect(await read('catalog:chat')).toContain('restored');
  } finally {
    release?.();
    await bootstrap.close();
  }
});
