import { describe, expect, it } from 'vitest';
import {
  lookupPreviewTurn,
  SessionLookupPreview
} from '../packages/agent-runtime/src/session-lookup.js';

const user = { role: 'user', content: '查找文档并更新标题。' };
const result = (id: string) => ({ role: 'tool', toolCallId: id, content: 'done' });
const write = { id: 'write', name: 'session.office', arguments: '{"operation":"edit"}' };
const lookup = { id: 'lookup', name: 'session.office', arguments: '{"operation":"listtemplates"}' };
const answer = 'The document title was updated. '.repeat(3);

describe.each(['driver', 'harness'])('%s session preview', (format) => {
  function assistant(...calls: (typeof write)[]) {
    return format === 'driver'
      ? { role: 'assistant', content: '', toolCalls: calls }
      : { role: 'assistant', content: calls.map((call) => ({ type: 'tool-call', ...call })) };
  }

  it('streams the answer after a write even if the turn started with a lookup', () => {
    const preview = new SessionLookupPreview(
      lookupPreviewTurn([
        user,
        assistant(lookup),
        result(lookup.id),
        assistant(write),
        result(write.id)
      ])
    );
    expect(preview.text(answer)).toBe(answer);
    expect(preview.text('Done.')).toBe('Done.');
  });

  it('defers the immediate follow-up to a catalog lookup', () => {
    const preview = new SessionLookupPreview(
      lookupPreviewTurn([
        { role: 'user', content: 'Show me the templates.' },
        assistant(lookup),
        result(lookup.id)
      ])
    );
    expect(preview.text(answer)).toBe('');
  });

  it('streams mixed batches and results without a matching call', () => {
    expect(
      lookupPreviewTurn([user, assistant(write, lookup), result(write.id), result(lookup.id)])
    ).toBe(false);
    expect(lookupPreviewTurn([user, assistant(lookup), result('unknown')])).toBe(false);
  });
});
