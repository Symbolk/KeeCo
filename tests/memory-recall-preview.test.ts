import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { contextPolicyPlugin } from '@keeco/harness';
import { CoreMemoryError, previewMemoryRecall } from '@keeco/plugins/builtin/memory/portable';
import type { MemoryDocumentView } from '@keeco/contracts';

it.each(['changed', 'revoked'] as const)(
  'rechecks document authority after preview selection: %s',
  async (failure) => {
    const context = new Context();
    const fiber = context.plugin(contextPolicyPlugin);
    await fiber;
    let selected = false;
    const scope = { kind: 'personal' as const, id: 'account' };
    try {
      const service = {
        async document(): Promise<MemoryDocumentView> {
          if (selected && failure === 'revoked') throw new CoreMemoryError('memory_denied');
          return {
            updatedAt: null,
            revision: selected ? 2 : 1,
            enabled: true,
            private: true,
            memory: { text: '每周四下午复盘' }
          };
        }
      };
      await expect(
        previewMemoryRecall(
          service,
          {},
          { query: '周四安排', scopes: [scope], maxBytes: 16384 },
          {
            async select(...args) {
              const selection = await context.contextPolicy.select(...args);
              selected = true;
              return selection;
            }
          },
          new AbortController().signal
        )
      ).rejects.toMatchObject({
        code: failure === 'changed' ? 'memory_conflict' : 'memory_denied'
      });
    } finally {
      await fiber.dispose();
    }
  }
);
