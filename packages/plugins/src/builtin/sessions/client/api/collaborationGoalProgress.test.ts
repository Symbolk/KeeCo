import { describe, expect, it } from 'vitest';
import { validGoalProgress } from '@keeco/plugins/builtin/sessions/client/api/collaborationGoalProgress';

const board = {
  id: 'goal',
  revision: 1,
  version: 2,
  state: 'active',
  title: 'PPT',
  accepted: 0,
  total: 1,
  artifactRequired: true,
  checks: 0,
  verificationScope: '主持人复核',
  tasks: [
    {
      id: 'delivery',
      revision: 1,
      objective: '交付文件',
      criteria: ['文件可用'],
      dependsOn: [],
      assignee: '主持人',
      state: 'verifying',
      attempt: 1
    }
  ]
};
describe('durable goal snapshot contract', () => {
  it('accepts a bounded pending board', () => expect(validGoalProgress(board, 'goal')).toBe(true));
  it('accepts revised goals and independently revised tasks without changing acceptance', () => {
    const revised = {
      ...board,
      revision: 3,
      version: 22,
      total: 2,
      tasks: [
        { ...board.tasks[0], revision: 3, state: 'running' },
        { ...board.tasks[0], id: 'analysis', revision: 1, state: 'queued', attempt: 0 }
      ]
    };
    expect(validGoalProgress(revised, 'goal')).toBe(true);
    expect(validGoalProgress({ ...revised, state: 'completed' }, 'goal')).toBe(false);
    const completed = {
      ...revised,
      state: 'completed',
      accepted: 2,
      checks: 2,
      tasks: revised.tasks.map((task) => ({ ...task, state: 'accepted' }))
    };
    expect(validGoalProgress(completed, 'goal')).toBe(true);
    expect(validGoalProgress(completed, 'other-goal')).toBe(false);
    expect(validGoalProgress({ ...completed, checks: 1 }, 'goal')).toBe(false);
    expect(
      validGoalProgress({ ...board, tasks: [{ ...board.tasks[0], revision: 4 }] }, 'goal')
    ).toBe(true);
  });
  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '3', null, undefined])(
    'rejects invalid goal and task revision %s',
    (revision) => {
      expect(validGoalProgress({ ...board, revision }, 'goal')).toBe(false);
      expect(
        validGoalProgress({ ...board, tasks: [{ ...board.tasks[0], revision }] }, 'goal')
      ).toBe(false);
    }
  );
  it('rejects mismatched goals and false completion counts', () => {
    expect(validGoalProgress(board, 'other')).toBe(false);
    expect(validGoalProgress({ ...board, accepted: 1 }, 'goal')).toBe(false);
    expect(validGoalProgress({ ...board, state: 'completed' }, 'goal')).toBe(false);
  });
  it('rejects duplicate tasks and malformed dependencies', () => {
    expect(
      validGoalProgress({ ...board, total: 2, tasks: [board.tasks[0], board.tasks[0]] }, 'goal')
    ).toBe(false);
    expect(
      validGoalProgress(
        { ...board, tasks: [{ ...board.tasks[0], dependsOn: ['foreign'] }] },
        'goal'
      )
    ).toBe(false);
  });
});
