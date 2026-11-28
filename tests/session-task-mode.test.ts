import { expect, it } from 'vitest';
import { sessionExecutionOptionsSchema } from '@keeco/contracts';
import {
  inheritedTaskMode,
  taskModeAllowsTool
} from '../packages/execution-plane/src/harness/task-mode.js';

it('separates task intent from approval choices and validates the contract', () => {
  expect(
    sessionExecutionOptionsSchema.parse({ taskMode: 'ask', approvalMode: 'full_access' })
  ).toEqual({ taskMode: 'ask', approvalMode: 'full_access' });
  expect(sessionExecutionOptionsSchema.safeParse({ taskMode: 'unknown' }).success).toBe(false);
  expect(
    taskModeAllowsTool('ask', {
      sideEffect: 'external-unknown',
      executionPin: { capability: 'project.process.run' }
    })
  ).toBe(false);
  expect(
    taskModeAllowsTool('plan', {
      sideEffect: 'idempotent',
      executionPin: { capability: 'agent.plan' }
    })
  ).toBe(true);
  expect(
    taskModeAllowsTool('ask', {
      sideEffect: 'idempotent',
      executionPin: { capability: 'agent.plan' }
    })
  ).toBe(false);
  expect(
    taskModeAllowsTool('plan', {
      sideEffect: 'idempotent',
      executionPin: { capability: 'agent.plan', operation: 'write' }
    })
  ).toBe(false);
  expect(taskModeAllowsTool('plan', undefined)).toBe(false);
  const renamedQuestion = {
    sideEffect: 'idempotent' as const,
    executionPin: { capability: 'test.ask' }
  };
  expect(taskModeAllowsTool('ask', renamedQuestion)).toBe(false);
  expect(taskModeAllowsTool('ask', { ...renamedQuestion, sessionRole: 'humanInput' })).toBe(true);
});
it('delegation and continuation cannot widen the parent task mode', () => {
  expect(inheritedTaskMode('ask', 'execute')).toBe('ask');
  expect(inheritedTaskMode('plan', 'execute')).toBe('plan');
  expect(inheritedTaskMode('plan', 'ask')).toBe('ask');
  expect(inheritedTaskMode('execute', 'plan')).toBe('plan');
  expect(inheritedTaskMode(undefined, 'execute')).toBe('execute');
});
