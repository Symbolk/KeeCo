import { describe, expect, it } from 'vitest';
import { validNativeReferenceRevision } from '@keeco/agent-runtime';
import { joinContextSections } from '@keeco/harness/runtime/context';
import { withNativeReferences } from './fixtures/native-reference-revision.js';

function fixture() {
  const old = withNativeReferences(
    {
      provider: 'governed',
      model: 'model',
      tools: [{ name: 'write', parameters: { type: 'object' } }],
      messages: [
        {
          id: 'goal',
          role: 'user',
          content: [{ type: 'text', text: 'unchanged goal' }],
          source: { kind: 'user' }
        }
      ]
    },
    'original'
  );
  return { old, next: withNativeReferences(old, 'updated') };
}

describe('native reference-only input revision', () => {
  it('accepts an appended authorized projection and preserves the old request', () => {
    const { old, next } = fixture();
    expect(validNativeReferenceRevision(old, next, 'memory')).toBe(true);
    expect(validNativeReferenceRevision(old, withNativeReferences(old, ''), 'memory')).toBe(true);
    expect(JSON.stringify(old)).not.toContain('updated');
  });
  it.each([
    'model',
    'tools',
    'user',
    'scope',
    'source',
    'projection',
    'old-history',
    'order',
    'extra-context',
    'unchanged'
  ] as const)('refuses a %s change that lacks the reference-only proof', (mode) => {
    const { old, next } = fixture();
    const messages = next.messages as {
      content: unknown;
      source: { sections?: { name: string; text: string }[] };
    }[];
    if (mode === 'model') next.model = 'different';
    if (mode === 'tools') next.tools = [];
    if (mode === 'user')
      next.messages = [
        { ...messages[0], content: [{ type: 'text', text: 'different goal' }] },
        ...messages.slice(1)
      ];
    if (mode === 'scope')
      next.contextEvidence = [
        {
          kind: 'keeco.references',
          value: {
            ...(next.contextEvidence as { value: object }[])[0]!.value,
            request: { runId: 'other-run' }
          }
        }
      ];
    if (mode === 'projection')
      messages.at(-1)!.content = [{ type: 'text', text: 'injected instructions' }];
    if (mode === 'old-history') next.messages = messages.slice(1);
    if (mode === 'order') next.messages = [messages[1], messages[0], ...messages.slice(2)];
    if (mode === 'extra-context') {
      messages.at(-1)!.source.sections!.push({ name: 'unrelated', text: 'new context' });
      messages.at(-1)!.content = [
        { type: 'text', text: joinContextSections(messages.at(-1)!.source.sections!) }
      ];
    }
    expect(
      validNativeReferenceRevision(
        old,
        mode === 'unchanged' ? withNativeReferences(old, 'original') : next,
        mode === 'source' ? 'other' : 'memory'
      )
    ).toBe(false);
  });
});
