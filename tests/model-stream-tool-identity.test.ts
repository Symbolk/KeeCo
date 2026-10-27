import { expect, it } from 'vitest';
import { GovernedLlmAdapter } from '@keeco/execution-plane';
import type { ModelClient } from '@keeco/agent-runtime';
import { createUserMessage } from '@keeco/harness/runtime/types';

it.each([
  [1, 2, 3, 4],
  [2, 5, 8, 11]
])(
  'keeps parallel attachment arguments with their call IDs for sparse indices %j',
  async (...indices) => {
    const calls = ['terms.md', 'relations.csv', 'invoices.csv', 'amounts.csv'].map(
      (filename, i) => ({
        id: `call-${i}`,
        name: 'data.ingest',
        arguments: JSON.stringify({ filename })
      })
    );
    const client: ModelClient = {
      id: 'test',
      async generate(request) {
        request.onDelta?.({ reasoning: 'inspect files' });
        calls.forEach((call, i) =>
          request.onDelta?.({ toolCall: { index: indices[i]!, ...call } })
        );
        return { content: null, toolCalls: calls };
      }
    };
    const adapter = new GovernedLlmAdapter({ route: { name: 'fixture' } }, () => client);
    const blocks = [];
    for await (const chunk of adapter.stream({
      provider: 'route',
      model: 'model',
      messages: [
        createUserMessage({
          content: [{ type: 'text', text: 'Analyze these four attachments' }],
          source: { kind: 'user' }
        })
      ]
    }))
      if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') blocks.push(chunk.block);
    expect(blocks).toEqual(calls.map((call) => ({ type: 'tool-call', ...call })));
  }
);
