import { installPortableRuntimePlatform } from '@keeco/harness/platform-portable';
import { HarnessHost, runtimePlatform } from '@keeco/harness/core';
import { LlmAdapter } from '@keeco/harness/runtime/models';
import { createUserMessage } from '@keeco/harness/runtime/types';
import { SessionId } from '@keeco/harness/runtime/session';
import { newEntityId } from '@keeco/ids';

installPortableRuntimePlatform();
export async function verifyContext() {
  const context = runtimePlatform().asyncContext<string>();
  const result = await Promise.all(
    ['first', 'second'].map((name) =>
      context.run(name, async () => {
        await Promise.resolve();
        const before = context.getStore();
        const child = await context.run(`${name}-nested`, async () => {
          await Promise.resolve();
          return context.getStore();
        });
        await new Promise((resolve) => setTimeout(resolve, name === 'first' ? 2 : 1));
        return [before, child, context.getStore()];
      })
    )
  );
  const outside = context.getStore();
  context.disable();
  return { result, outside };
}
export async function verifyLoop(): Promise<{
  initiated: boolean;
  end: unknown;
  checkpoint: number[];
  bytes: number[];
  services: unknown;
}> {
  const host = new HarnessHost();
  const generation = await host.prepare({
    publicationId: 'portable-test',
    entries: [],
    moduleResolver: {
      import: async () => {
        throw new Error('no external modules');
      },
      list: () => []
    }
  });
  const ctx = generation.internalContext();
  let initiated = false;
  class Model extends LlmAdapter {
    async *stream() {
      await Promise.resolve();
      initiated = ctx.agents.currentInitiator() !== undefined;
      yield { type: 'block-start' as const, index: 0, blockType: 'text' as const };
      yield { type: 'text-delta' as const, index: 0, text: 'test completion' };
      yield {
        type: 'block-end' as const,
        index: 0,
        block: { type: 'text' as const, text: 'test completion' }
      };
      yield { type: 'finish' as const, reason: { kind: 'stop' as const } };
    }
  }
  ctx.llm.registerAdapter(['portable-test'], new Model());
  const handle = await ctx.agents.create({
    sessionId: SessionId(newEntityId()),
    agentOptions: { provider: 'portable-test', model: 'test' }
  });
  try {
    handle.agent.followup(
      createUserMessage({
        source: { kind: 'user', inputId: 'input' },
        content: [{ type: 'text', text: 'Protocol regression' }]
      })
    );
    await handle.agent.whenIdle();
    const events = handle.agent.session.workingEvents();
    const state = { map: new Map([['complete', new Set([1, 2])]]), bytes: new Uint8Array([3, 4]) };
    const restored = runtimePlatform().checkpoint.deserialize(
      runtimePlatform().checkpoint.serialize(state)
    ) as typeof state;
    return {
      initiated,
      end: events.at(-1)?.data,
      checkpoint: [...restored.map.get('complete')!],
      bytes: [...restored.bytes],
      services: generation.snapshot(false).services
    };
  } finally {
    await handle.dispose();
    await host.close();
  }
}
