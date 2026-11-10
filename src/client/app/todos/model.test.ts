import { emptyTodoDetails } from '@keeco/contracts';
import { describe, expect, it } from 'vitest';
import type { PersonalTodo } from '@keeco/contracts';
import { todoListMeta } from './model';
import { filterTodos, emptyTodoFilter } from './TodoFilters';

const now = new Date('2026-11-10T04:00:00.000Z');
function todo(details: PersonalTodo['details'], sharing?: PersonalTodo['sharing']): PersonalTodo {
  return {
    id: '019a0000-0000-7000-8000-000000000001',
    title: '补充外部应用的权限清单',
    completed: false,
    revision: 1,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...(details ? { details } : {}),
    ...(sharing ? { sharing } : {})
  };
}

describe('todoListMeta', () => {
  it('shows the overdue project and priority together', () => {
    const meta = todoListMeta(
      todo({
        ...emptyTodoDetails('Asia/Shanghai'),
        priority: 'high',
        due: { kind: 'instant', value: '2026-11-09T10:00:00.000Z' }
      }),
      { now, projectName: '产品研发' }
    );
    expect(meta).toEqual({
      text: '昨天 18:00 · 产品研发 · 高优先级',
      alert: true
    });
  });

  it('keeps an undated list name without repeating the empty time inside a group', () => {
    const item = todo({ ...emptyTodoDetails('Asia/Shanghai'), list: '个人计划' });
    expect(todoListMeta(item, { now }).text).toBe('未设时间 · 个人计划');
    expect(todoListMeta(item, { now, omitUndated: true }).text).toBe('个人计划');
  });
});

it('sorts timed, whole-day and undated todos by their actual deadlines', () => {
  const details = emptyTodoDetails('Asia/Shanghai');
  const undated = todo(details);
  const day = todo({ ...details, due: { kind: 'date', value: '1970-01-01' } });
  const midnight = todo({ ...details, due: { kind: 'instant', value: '1970-01-01T00:00:00Z' } });
  expect(filterTodos([undated, day, midnight], emptyTodoFilter)).toEqual([midnight, day, undated]);
});
