import { describe, expect, it } from 'vitest';
import { emptyTodoDetails } from '@keeco/contracts';
import { mergeTodoEdits } from './merge';

describe('todo conflict resolution', () => {
  it('retains independent remote changes and asks only about overlapping changes', () => {
    const base = { title: '初稿', details: emptyTodoDetails() };
    const mine = { title: '我的标题', details: { ...base.details, description: '我的描述' } };
    const latest = {
      title: '最新标题',
      details: { ...base.details, priority: 'high' as const, tags: ['远端'] }
    };
    const result = mergeTodoEdits(base, mine, latest);
    expect(result.conflicts).toEqual(['title']);
    expect(result.merged.details).toMatchObject({
      description: '我的描述',
      priority: 'high',
      tags: ['远端']
    });
  });
  it('does not resurrect a child removed remotely when local children were unchanged', () => {
    const base = {
      title: '准备',
      details: { ...emptyTodoDetails(), subtasks: [{ title: '资料', completed: false }] }
    };
    const mine = { ...base, title: '准备资料' };
    const latest = { ...base, details: { ...base.details, subtasks: [] } };
    expect(mergeTodoEdits(base, mine, latest)).toEqual({
      merged: { ...latest, title: mine.title },
      conflicts: []
    });
  });
});
