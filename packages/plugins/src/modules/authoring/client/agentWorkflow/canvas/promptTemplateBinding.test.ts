import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { promptMentionTrigger } from './promptTemplateBinding';
import {
  normalizeMentionRange,
  normalizePromptTemplate,
  resolvePromptVariableReplacement,
  variableToken
} from './promptTemplateBinding';

describe('prompt template variable binding helpers', () => {
  it('normalizes variable token whitespace while preserving ordinary braces', () => {
    expect(normalizePromptTemplate('{{ start.request.question }}')).toBe(
      '{{start.request.question}}'
    );
    expect(normalizePromptTemplate('文本 {示例} 和 {{unknown path}}')).toBe(
      '文本 {示例} 和 {{unknown path}}'
    );
  });

  it('expands all trigger-side braces into one replacement range', () => {
    expect(normalizeMentionRange('{{{que}}}', { from: 3, to: 6 })).toEqual({ from: 0, to: 9 });
    expect(normalizeMentionRange('{{{{que}}}}}', { from: 4, to: 7 })).toEqual({ from: 0, to: 12 });
  });

  it('creates a single canonical token for valid paths', () => {
    expect(variableToken(' start.request.question ')).toBe('{{start.request.question}}');
    expect(variableToken('not a path')).toBe('');
  });

  it('resolves a saved mention against the current document without guessing offsets', () => {
    expect(
      resolvePromptVariableReplacement('{que}', { from: 0, triggerCharacter: '{' }, 'que')
    ).toEqual({ from: 0, to: 5, query: 'que' });
    expect(
      resolvePromptVariableReplacement('prefix {que}', { from: 7, triggerCharacter: '{' }, 'que')
    ).toEqual({ from: 7, to: 12, query: 'que' });
    expect(
      resolvePromptVariableReplacement('prefix text', { from: 7, triggerCharacter: '{' }, 'que')
    ).toBeUndefined();
    expect(
      resolvePromptVariableReplacement('{{{que}}}', { from: 1, triggerCharacter: '{' }, 'que')
    ).toEqual({ from: 0, to: 9, query: 'que' });
    expect(
      resolvePromptVariableReplacement('{{}}', { from: 0, triggerCharacter: '{{' }, '')
    ).toEqual({ from: 0, to: 4, query: '' });
    expect(
      resolvePromptVariableReplacement('{que}', { from: 0, triggerCharacter: '{' }, 'stale')
    ).toEqual({ from: 0, to: 5, query: 'que' });
  });

  it('recognizes the auto-paired brace transaction', () => {
    const state = EditorState.create();
    const transaction = state.update({
      changes: { from: 0, insert: '{}' },
      selection: { anchor: 1 }
    });
    expect(promptMentionTrigger(transaction)).toBeUndefined();

    const second = transaction.state.update({
      changes: { from: 1, insert: '{' },
      selection: { anchor: 2 }
    });
    expect(promptMentionTrigger(second)).toMatchObject({ from: 0, to: 2, triggerCharacter: '{{' });

    const direct = EditorState.create().update({
      changes: { from: 0, insert: '{{' },
      selection: { anchor: 2 }
    });
    expect(promptMentionTrigger(direct)).toMatchObject({ from: 0, to: 2, triggerCharacter: '{{' });
  });
});
